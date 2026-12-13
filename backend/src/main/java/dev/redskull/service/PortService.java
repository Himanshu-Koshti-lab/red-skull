package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import dev.redskull.dto.Dtos.PortForward;
import io.fabric8.kubernetes.client.KubernetesClient;
import org.springframework.stereotype.Service;

import java.util.*;

/**
 * The sidebar's port-forwards: the main apps only, i.e. the Services with a known local port (the
 * {@code redskull.dev/local-port} annotation, else the {@code redskull.local-ports} setting). Agents, databases and
 * other internal Services have none, so they are left out. Red Skull runs in the cluster and cannot forward to your
 * machine: the browser checks whether the forward is up and offers the command.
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

	public List<PortForward> forwards() {
		List<PortForward> out = new ArrayList<>();
		for (var svc : client.services().inAnyNamespace().list().getItems()) {
			var spec = svc.getSpec();
			if (spec == null || PodService.safe(spec.getPorts()).isEmpty()) continue;
			String ns = svc.getMetadata().getNamespace();
			String name = svc.getMetadata().getName();
			var annotations = svc.getMetadata().getAnnotations();
			Integer local = parsePort(annotations == null ? null : annotations.get(LOCAL_PORT_ANNOTATION));
			if (local == null) local = configured.get(ns + "/" + name);
			if (local == null) continue;
			Integer port = spec.getPorts().get(0).getPort();
			String app = svc.getMetadata().getLabels() == null ? null : svc.getMetadata().getLabels().get("app.kubernetes.io/name");
			out.add(new PortForward(ns, app == null || app.isBlank() ? name : app, name, port == null ? 0 : port, local));
		}
		out.sort(Comparator.comparing(PortForward::namespace).thenComparing(PortForward::app));
		return out;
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
}
