package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import dev.redskull.dto.Dtos.PortEntry;
import dev.redskull.dto.Dtos.ServicePort;
import io.fabric8.kubernetes.api.model.Pod;
import io.fabric8.kubernetes.client.KubernetesClient;
import org.springframework.stereotype.Service;

import java.util.*;

/**
 * The Ports view: every Service with the app it selects, its ports and the local port of a {@code kubectl
 * port-forward} to it. Red Skull usually runs in the cluster, so it cannot forward to your machine itself: it gives
 * the command, and the browser checks whether the forward is up.
 */
@Service
public class PortService {

	static final String LOCAL_PORT_ANNOTATION = "redskull.dev/local-port";

	private final KubernetesClient client;
	/** namespace/service → local port, from {@code redskull.local-ports}. */
	private final Map<String, Integer> configured = new HashMap<>();

	public PortService(KubernetesClient client, RedSkullProperties props) {
		this.client = client;
		for (String entry : props.localPorts()) {
			int eq = entry.lastIndexOf('=');
			Integer port = eq > 0 ? parsePort(entry.substring(eq + 1)) : null;
			if (port != null) configured.put(entry.substring(0, eq).trim(), port);
		}
	}

	/** {@code namespaces} empty: every namespace. */
	public List<PortEntry> ports(Collection<String> namespaces) {
		Set<String> nsFilter = new HashSet<>(namespaces);
		var services = client.services().inAnyNamespace().list().getItems().stream()
				.filter(s -> nsFilter.isEmpty() || nsFilter.contains(s.getMetadata().getNamespace())).toList();
		List<Pod> pods = client.pods().inAnyNamespace().list().getItems().stream()
				.filter(p -> nsFilter.isEmpty() || nsFilter.contains(p.getMetadata().getNamespace())).toList();

		List<PortEntry> out = new ArrayList<>();
		for (var svc : services) {
			var spec = svc.getSpec();
			if (spec == null || PodService.safe(spec.getPorts()).isEmpty()) continue;
			String ns = svc.getMetadata().getNamespace();
			String name = svc.getMetadata().getName();
			Map<String, String> selector = spec.getSelector();
			List<Pod> selected = selector == null || selector.isEmpty() ? List.of()
					: pods.stream().filter(p -> ns.equals(p.getMetadata().getNamespace()) && matches(p, selector)).toList();
			int ready = (int) selected.stream().filter(PortService::podReady).count();
			String app = selected.isEmpty() ? name : PodService.appOf(selected.get(0), PodService.workloadOf(selected.get(0))[1]);

			Integer annotated = parsePort(svc.getMetadata().getAnnotations() == null ? null
					: svc.getMetadata().getAnnotations().get(LOCAL_PORT_ANNOTATION));
			Integer fromConfig = configured.get(ns + "/" + name);
			var ports = spec.getPorts();
			List<ServicePort> list = new ArrayList<>();
			for (int i = 0; i < ports.size(); i++) {
				var p = ports.get(i);
				int port = p.getPort() == null ? 0 : p.getPort();
				// The annotation and the config name one port: the Service's first. Other ports get a suggestion.
				int local;
				String source;
				if (i == 0 && annotated != null) {
					local = annotated;
					source = "annotation";
				} else if (i == 0 && fromConfig != null) {
					local = fromConfig;
					source = "config";
				} else {
					local = suggest(port);
					source = "suggested";
				}
				String target = p.getTargetPort() == null ? String.valueOf(port)
						: p.getTargetPort().getIntVal() != null ? String.valueOf(p.getTargetPort().getIntVal()) : p.getTargetPort().getStrVal();
				list.add(new ServicePort(p.getName(), port, target, p.getProtocol() == null ? "TCP" : p.getProtocol(),
						p.getNodePort(), local, source));
			}
			out.add(new PortEntry(ns, app, name, spec.getType() == null ? "ClusterIP" : spec.getType(), spec.getClusterIP(),
					ready, selected.size(), list));
		}
		out.sort(Comparator.comparing(PortEntry::namespace).thenComparing(PortEntry::app).thenComparing(PortEntry::service));
		return out;
	}

	/** A free-looking local port: the port itself from 1024 up (no root needed), else 8000 + port. */
	static int suggest(int port) {
		return port >= 1024 ? port : 8000 + port;
	}

	private static Integer parsePort(String s) {
		if (s == null) return null;
		try {
			int p = Integer.parseInt(s.trim());
			return p > 0 && p < 65536 ? p : null;
		} catch (NumberFormatException e) {
			return null;
		}
	}

	private static boolean matches(Pod p, Map<String, String> selector) {
		var labels = p.getMetadata().getLabels();
		return labels != null && labels.entrySet().containsAll(selector.entrySet());
	}

	private static boolean podReady(Pod p) {
		return p.getStatus() != null && PodService.safe(p.getStatus().getConditions()).stream()
				.anyMatch(c -> "Ready".equals(c.getType()) && "True".equals(c.getStatus()));
	}
}
