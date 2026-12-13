package dev.redskull.service;

import dev.redskull.dto.Dtos.Connection;
import io.fabric8.kubernetes.api.model.*;
import io.fabric8.kubernetes.client.KubernetesClient;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.function.BiConsumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * App-to-app connections as the apps are <em>configured</em>, for the landing page's graph view.
 *
 * <p>Kubernetes keeps no record of who talks to whom, so this reads each pod's env vars (literal values and
 * ConfigMap references, {@code envFrom} ConfigMaps) and its mounted ConfigMaps, and looks for Service names in
 * them ({@code postgres.pgaas.svc:5432}, {@code http://rpaas-pgaas-agent:8080}, ...). A Service is resolved to
 * the app of the pods its selector matches. Secrets are never read. Only names leave this class: the service,
 * and where the reference was found (env var name or ConfigMap key), never a value.
 */
@Service
public class ConnectionService {

	/** Longest value scanned; bigger ConfigMap files are skipped. */
	static final int MAX_VALUE = 256 * 1024;
	/** Most "found in" entries kept per connection. */
	static final int MAX_VIA = 6;

	private static final Pattern TOKEN = Pattern.compile("[A-Za-z0-9][A-Za-z0-9.-]*");
	private static final Pattern NAME = Pattern.compile("[a-z0-9]([-a-z0-9]*[a-z0-9])?");
	private static final Pattern HOST_KEY = Pattern.compile(
			".*(HOST|HOSTNAME|URL|URI|ADDR|ADDRESS|ENDPOINT|SERVER|SERVICE|UPSTREAM|BROKER|BROKERS)$",
			Pattern.CASE_INSENSITIVE);

	private final KubernetesClient client;

	public ConnectionService(KubernetesClient client) {
		this.client = client;
	}

	/** A reference to a Service: its name and namespace. */
	record ServiceRef(String service, String namespace) {
	}

	/** The app a Service leads to. */
	record Target(String namespace, String app) {
	}

	public List<Connection> connections() {
		List<Pod> pods = client.pods().inAnyNamespace().list().getItems();
		Map<ServiceRef, Target> targets = serviceTargets(pods,
				client.services().inAnyNamespace().list().getItems());

		Map<String, Map<String, String>> configMaps = new HashMap<>();
		Map<String, Builder> edges = new TreeMap<>();
		for (Pod pod : pods) {
			String ns = pod.getMetadata().getNamespace();
			String app = PodService.appOf(pod, PodService.workloadOf(pod)[1]);
			Set<String> sidecars = PodService.sidecarNames(pod);
			// The sidecar container being scanned, or null for the app's own containers and the pod's volumes.
			String[] inSidecar = {null};
			BiConsumer<String, String> scan = (key, value) -> {
				// key: what is shown as "found in"; the env var / ConfigMap key name decides how bare names are read
				String keyName = key.contains(" ") ? key.substring(key.lastIndexOf(' ') + 1) : key;
				if (keyName.contains(":")) keyName = keyName.substring(keyName.lastIndexOf(':') + 1);
				for (ServiceRef ref : references(keyName, value, ns)) {
					Target t = targets.get(ref);
					if (t == null || (t.namespace().equals(ns) && t.app().equals(app))) continue;
					edges.computeIfAbsent(ns + "/" + app + ">" + t.namespace() + "/" + t.app(),
							k -> new Builder(ns, app, t.namespace(), t.app())).add(ref, key, inSidecar[0]);
				}
			};

			PodService.allContainers(pod).forEach(c -> {
				inSidecar[0] = sidecars.contains(c.getName()) ? c.getName() : null;
				for (var e : PodService.safe(c.getEnv())) {
					if (e.getValueFrom() == null) {
						scan.accept("env " + e.getName(), e.getValue());
					} else if (e.getValueFrom().getConfigMapKeyRef() != null) {
						var ref = e.getValueFrom().getConfigMapKeyRef();
						scan.accept("env " + e.getName(), configMap(configMaps, ns, ref.getName()).get(ref.getKey()));
					}
				}
				for (var from : PodService.safe(c.getEnvFrom())) {
					if (from.getConfigMapRef() == null) continue;
					String cm = from.getConfigMapRef().getName();
					String prefix = Objects.requireNonNullElse(from.getPrefix(), "");
					configMap(configMaps, ns, cm).forEach((k, v) -> scan.accept("env " + prefix + k, v));
				}
			});
			inSidecar[0] = null;
			for (var vol : PodService.safe(pod.getSpec().getVolumes())) {
				if (vol.getConfigMap() == null) continue;
				String cm = vol.getConfigMap().getName();
				configMap(configMaps, ns, cm).forEach((k, v) -> scan.accept("configmap/" + cm + ":" + k, v));
			}
		}
		return edges.values().stream().map(Builder::build).toList();
	}

	/** Each Service with a selector, mapped to the app of the first pod it selects (in its namespace). */
	static Map<ServiceRef, Target> serviceTargets(List<Pod> pods, List<io.fabric8.kubernetes.api.model.Service> services) {
		Map<ServiceRef, Target> out = new HashMap<>();
		for (var svc : services) {
			Map<String, String> selector = svc.getSpec() == null ? null : svc.getSpec().getSelector();
			if (selector == null || selector.isEmpty()) continue;
			String ns = svc.getMetadata().getNamespace();
			pods.stream()
					.filter(p -> ns.equals(p.getMetadata().getNamespace()))
					.filter(p -> p.getMetadata().getLabels() != null
							&& p.getMetadata().getLabels().entrySet().containsAll(selector.entrySet()))
					.findFirst()
					.ifPresent(p -> out.put(new ServiceRef(svc.getMetadata().getName(), ns),
							new Target(ns, PodService.appOf(p, PodService.workloadOf(p)[1]))));
		}
		return out;
	}

	/**
	 * The Services a config value may point at. {@code svc.ns}, {@code svc.ns.svc} and
	 * {@code svc.ns.svc.cluster.local} name a Service anywhere. A bare {@code svc} means the pod's own namespace,
	 * but only when it reads like a host: {@code scheme://svc}, {@code user@svc}, {@code svc:port}, or the whole
	 * value of a key such as {@code DB_HOST} or {@code API_URL} (so a value like {@code postgres} for a user name
	 * is not taken for the Service {@code postgres}).
	 */
	static Set<ServiceRef> references(String key, String value, String namespace) {
		Set<ServiceRef> out = new LinkedHashSet<>();
		if (value == null || value.isBlank() || value.length() > MAX_VALUE) return out;
		boolean hostKey = key != null && HOST_KEY.matcher(key).matches();
		Matcher m = TOKEN.matcher(value);
		while (m.find()) {
			String token = m.group();
			while (token.endsWith(".") || token.endsWith("-")) token = token.substring(0, token.length() - 1);
			String host = token.toLowerCase(Locale.ROOT);
			if (host.endsWith(".svc.cluster.local")) host = host.substring(0, host.length() - ".svc.cluster.local".length());
			else if (host.endsWith(".svc")) host = host.substring(0, host.length() - ".svc".length());
			String[] parts = host.split("\\.");
			if (parts.length == 2 && NAME.matcher(parts[0]).matches() && NAME.matcher(parts[1]).matches()) {
				out.add(new ServiceRef(parts[0], parts[1]));
			} else if (parts.length == 1 && NAME.matcher(host).matches() && !host.chars().allMatch(Character::isDigit)) {
				int start = m.start();
				int end = m.start() + token.length();
				boolean afterScheme = start >= 3 && value.startsWith("://", start - 3);
				boolean afterUser = start >= 1 && value.charAt(start - 1) == '@';
				boolean beforePort = end + 1 < value.length() && value.charAt(end) == ':'
						&& Character.isDigit(value.charAt(end + 1));
				boolean wholeHostValue = hostKey && value.trim().equalsIgnoreCase(token);
				if (afterScheme || afterUser || beforePort || wholeHostValue) out.add(new ServiceRef(host, namespace));
			}
		}
		return out;
	}

	private Map<String, String> configMap(Map<String, Map<String, String>> cache, String ns, String name) {
		return cache.computeIfAbsent(ns + "/" + name, k -> {
			try {
				ConfigMap cm = client.configMaps().inNamespace(ns).withName(name).get();
				return cm == null || cm.getData() == null ? Map.of() : cm.getData();
			} catch (RuntimeException e) {
				return Map.of(); // not readable: no connections from it
			}
		});
	}

	private static final class Builder {
		private final String fromNs, fromApp, toNs, toApp;
		private final Set<String> services = new TreeSet<>();
		private final Set<String> via = new LinkedHashSet<>();
		private final Set<String> sidecars = new TreeSet<>();
		private boolean direct;

		Builder(String fromNs, String fromApp, String toNs, String toApp) {
			this.fromNs = fromNs;
			this.fromApp = fromApp;
			this.toNs = toNs;
			this.toApp = toApp;
		}

		void add(ServiceRef ref, String where, String sidecar) {
			services.add(ref.service() + "." + ref.namespace());
			if (sidecar == null) direct = true;
			else sidecars.add(sidecar);
			if (via.size() < MAX_VIA) via.add(sidecar == null ? where : where + " (sidecar " + sidecar + ")");
		}

		Connection build() {
			return new Connection(fromNs, fromApp, toNs, toApp, List.copyOf(services), List.copyOf(via),
					List.copyOf(sidecars), direct);
		}
	}
}
