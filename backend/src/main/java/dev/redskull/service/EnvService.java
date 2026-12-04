package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import dev.redskull.dto.Dtos.EnvResponse;
import dev.redskull.dto.Dtos.EnvVar;
import dev.redskull.security.Roles;
import io.fabric8.kubernetes.api.model.*;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.dsl.ExecWatch;
import org.springframework.stereotype.Service;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
public class EnvService {

	static final String MASK = "••••••••";
	private static final Pattern LABEL_REF = Pattern.compile("metadata\\.(labels|annotations)\\['(.+)']");

	private final KubernetesClient client;
	private final PodService podService;
	private final RedSkullProperties props;

	public EnvService(KubernetesClient client, PodService podService, RedSkullProperties props) {
		this.client = client;
		this.podService = podService;
		this.props = props;
	}

	/**
	 * Env vars as declared in the pod spec (env + envFrom), with ConfigMap/field refs resolved.
	 * Secret values are masked unless {@code reveal} is requested and allowed.
	 */
	public EnvResponse specEnv(String namespace, String podName, String containerName, boolean reveal) {
		Pod pod = podService.getPod(namespace, podName);
		Container container = podService.getContainer(pod, containerName);
		List<String> warnings = new ArrayList<>();
		boolean showSecrets = mayReveal(reveal, warnings);
		Lookups lookups = new Lookups(namespace, warnings);
		Map<String, EnvVar> out = new LinkedHashMap<>();

		// envFrom first: explicit env entries override them, as in Kubernetes.
		for (EnvFromSource from : PodService.safe(container.getEnvFrom())) {
			String prefix = Objects.requireNonNullElse(from.getPrefix(), "");
			if (from.getConfigMapRef() != null) {
				String cm = from.getConfigMapRef().getName();
				lookups.configMap(cm).forEach((k, v) ->
						out.put(prefix + k, new EnvVar(prefix + k, v, "configMap", "configmap/" + cm, false)));
			}
			if (from.getSecretRef() != null) {
				String s = from.getSecretRef().getName();
				lookups.secret(s).forEach((k, v) -> out.put(prefix + k,
						new EnvVar(prefix + k, showSecrets ? v : MASK, "secret", "secret/" + s, !showSecrets)));
			}
		}

		for (io.fabric8.kubernetes.api.model.EnvVar e : PodService.safe(container.getEnv())) {
			out.put(e.getName(), resolve(e, pod, container, lookups, showSecrets));
		}
		return new EnvResponse(containerName, "spec", new ArrayList<>(out.values()), warnings);
	}

	/** Runs {@code env} inside the running container: the real process environment. */
	public EnvResponse runtimeEnv(String namespace, String podName, String containerName, boolean reveal) {
		if (!props.allowExec()) {
			return new EnvResponse(containerName, "runtime", List.of(),
					List.of("Runtime env (exec) is disabled on the server (redskull.allow-exec=false)."));
		}
		if (!Roles.currentUserIsAdmin()) {
			return new EnvResponse(containerName, "runtime", List.of(),
					List.of("Runtime env runs a command inside the container and needs the ADMIN role."));
		}
		Pod pod = podService.getPod(namespace, podName);
		podService.getContainer(pod, containerName);

		var stdout = new ByteArrayOutputStream();
		var stderr = new ByteArrayOutputStream();
		List<String> warnings = new ArrayList<>();
		try (ExecWatch watch = client.pods().inNamespace(namespace).withName(podName).inContainer(containerName)
				.writingOutput(stdout).writingError(stderr).exec("env")) {
			Integer code = watch.exitCode().get(15, TimeUnit.SECONDS);
			if (code != null && code != 0) {
				warnings.add("`env` exited with code " + code + ": " + stderr.toString(StandardCharsets.UTF_8).trim());
			}
		} catch (Exception e) {
			String msg = Objects.requireNonNullElse(e.getMessage(), e.getClass().getSimpleName());
			warnings.add("Could not exec `env` in the container (distroless/scratch images have no shell tools, "
					+ "or the container is not running): " + msg);
			return new EnvResponse(containerName, "runtime", List.of(), warnings);
		}

		Set<String> secretNames = secretBackedNames(pod, podService.getContainer(pod, containerName));
		boolean showSecrets = mayReveal(reveal, warnings);
		List<EnvVar> vars = new ArrayList<>();
		for (String line : stdout.toString(StandardCharsets.UTF_8).split("\n")) {
			int eq = line.indexOf('=');
			if (eq <= 0) continue; // continuation of a multi-line value, ignore
			String name = line.substring(0, eq);
			String value = line.substring(eq + 1);
			boolean secret = secretNames.contains(name);
			boolean mask = secret && !showSecrets;
			vars.add(new EnvVar(name, mask ? MASK : value, secret ? "secret" : "runtime", null, mask));
		}
		vars.sort(Comparator.comparing(EnvVar::name));
		return new EnvResponse(containerName, "runtime", vars, warnings);
	}

	private boolean mayReveal(boolean requested, List<String> warnings) {
		if (!requested) return false;
		if (!props.allowSecretReveal()) {
			warnings.add("Secret reveal is disabled on the server (redskull.allow-secret-reveal=false).");
			return false;
		}
		if (!Roles.currentUserIsAdmin()) {
			warnings.add("Revealing secret values needs the ADMIN role.");
			return false;
		}
		return true;
	}

	private Set<String> secretBackedNames(Pod pod, Container c) {
		Set<String> names = new HashSet<>();
		for (var e : PodService.safe(c.getEnv())) {
			if (e.getValueFrom() != null && e.getValueFrom().getSecretKeyRef() != null) names.add(e.getName());
		}
		var lookups = new Lookups(pod.getMetadata().getNamespace(), new ArrayList<>());
		for (var from : PodService.safe(c.getEnvFrom())) {
			if (from.getSecretRef() != null) {
				String prefix = Objects.requireNonNullElse(from.getPrefix(), "");
				lookups.secret(from.getSecretRef().getName()).keySet().forEach(k -> names.add(prefix + k));
			}
		}
		return names;
	}

	private EnvVar resolve(io.fabric8.kubernetes.api.model.EnvVar e, Pod pod, Container c, Lookups lookups,
			boolean showSecrets) {
		EnvVarSource src = e.getValueFrom();
		if (src == null) {
			return new EnvVar(e.getName(), Objects.requireNonNullElse(e.getValue(), ""), "literal", null, false);
		}
		if (src.getConfigMapKeyRef() != null) {
			var ref = src.getConfigMapKeyRef();
			String v = lookups.configMap(ref.getName()).get(ref.getKey());
			return new EnvVar(e.getName(), v, "configMap", "configmap/" + ref.getName() + ":" + ref.getKey(), false);
		}
		if (src.getSecretKeyRef() != null) {
			var ref = src.getSecretKeyRef();
			String v = showSecrets ? lookups.secret(ref.getName()).get(ref.getKey()) : MASK;
			return new EnvVar(e.getName(), v, "secret", "secret/" + ref.getName() + ":" + ref.getKey(), !showSecrets);
		}
		if (src.getFieldRef() != null) {
			String path = src.getFieldRef().getFieldPath();
			return new EnvVar(e.getName(), fieldValue(pod, path), "field", path, false);
		}
		if (src.getResourceFieldRef() != null) {
			var ref = src.getResourceFieldRef();
			String resource = ref.getResource(); // e.g. limits.cpu
			var res = c.getResources();
			String value = null;
			if (res != null) {
				String[] parts = resource.split("\\.", 2);
				Map<String, Quantity> m = "limits".equals(parts[0]) ? res.getLimits() : res.getRequests();
				if (m != null && parts.length == 2 && m.get(parts[1]) != null) value = m.get(parts[1]).toString();
			}
			return new EnvVar(e.getName(), value == null ? "(node allocatable)" : value, "resource", resource, false);
		}
		return new EnvVar(e.getName(), null, "unknown", null, false);
	}

	private static String fieldValue(Pod pod, String path) {
		var meta = pod.getMetadata();
		Matcher m = LABEL_REF.matcher(path);
		if (m.matches()) {
			Map<String, String> map = m.group(1).equals("labels") ? meta.getLabels() : meta.getAnnotations();
			return map == null ? null : map.get(m.group(2));
		}
		return switch (path) {
			case "metadata.name" -> meta.getName();
			case "metadata.namespace" -> meta.getNamespace();
			case "metadata.uid" -> meta.getUid();
			case "spec.nodeName" -> pod.getSpec().getNodeName();
			case "spec.serviceAccountName" -> pod.getSpec().getServiceAccountName();
			case "status.podIP" -> pod.getStatus().getPodIP();
			case "status.hostIP" -> pod.getStatus().getHostIP();
			default -> null;
		};
	}

	/** Per-request cache of ConfigMap/Secret reads. */
	private final class Lookups {
		private final String namespace;
		private final List<String> warnings;
		private final Map<String, Map<String, String>> configMaps = new HashMap<>();
		private final Map<String, Map<String, String>> secrets = new HashMap<>();

		Lookups(String namespace, List<String> warnings) {
			this.namespace = namespace;
			this.warnings = warnings;
		}

		Map<String, String> configMap(String name) {
			return configMaps.computeIfAbsent(name, n -> {
				try {
					ConfigMap cm = client.configMaps().inNamespace(namespace).withName(n).get();
					if (cm == null) {
						warnings.add("ConfigMap " + n + " not found");
						return Map.of();
					}
					return new TreeMap<>(Objects.requireNonNullElse(cm.getData(), Map.of()));
				} catch (RuntimeException ex) {
					warnings.add("Cannot read ConfigMap " + n + ": " + ex.getMessage());
					return Map.of();
				}
			});
		}

		Map<String, String> secret(String name) {
			return secrets.computeIfAbsent(name, n -> {
				try {
					Secret s = client.secrets().inNamespace(namespace).withName(n).get();
					if (s == null) {
						warnings.add("Secret " + n + " not found");
						return Map.of();
					}
					Map<String, String> out = new TreeMap<>();
					Objects.requireNonNullElse(s.getData(), Map.<String, String>of()).forEach((k, v) ->
							out.put(k, new String(Base64.getDecoder().decode(v), StandardCharsets.UTF_8)));
					return out;
				} catch (RuntimeException ex) {
					warnings.add("Cannot read Secret " + n + ": " + ex.getMessage());
					return Map.of();
				}
			});
		}
	}
}
