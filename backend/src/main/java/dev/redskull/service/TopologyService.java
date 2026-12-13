package dev.redskull.service;

import dev.redskull.dto.Dtos.Connection;
import dev.redskull.dto.Dtos.Topology;
import dev.redskull.dto.Dtos.TopologyEdge;
import dev.redskull.dto.Dtos.TopologyNode;
import io.fabric8.kubernetes.api.model.*;
import io.fabric8.kubernetes.api.model.apps.DaemonSet;
import io.fabric8.kubernetes.api.model.apps.Deployment;
import io.fabric8.kubernetes.api.model.apps.ReplicaSet;
import io.fabric8.kubernetes.api.model.apps.StatefulSet;
import io.fabric8.kubernetes.api.model.networking.v1.Ingress;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.KubernetesClientException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.function.Supplier;

/**
 * The resources of the selected namespaces and how they hang together, for the graph view:
 * Ingress → Service → Pod (by the Service's selector), Deployment → ReplicaSet → Pod and StatefulSet / DaemonSet →
 * Pod (by owner), Pod → ConfigMap / Secret / PersistentVolumeClaim (volumes, env and envFrom), and an app → the
 * Service it is configured to reach (see {@link ConnectionService}).
 *
 * <p>Every resource carries the app it belongs to, so the view can draw one card per app. Secrets are known only by
 * the names pod specs give; they are never listed or read. Kinds the service account may not list (Ingresses,
 * PVCs on a trimmed install) are left out rather than failing the whole view.
 */
@Service
public class TopologyService {

	private static final Logger log = LoggerFactory.getLogger(TopologyService.class);
	/** Mounted into every pod by Kubernetes itself: noise in the view. */
	private static final Set<String> SKIP_CONFIGMAPS = Set.of("kube-root-ca.crt", "openshift-service-ca.crt");

	private final KubernetesClient client;
	private final ConnectionService connections;

	public TopologyService(KubernetesClient client, ConnectionService connections) {
		this.client = client;
		this.connections = connections;
	}

	/** {@code namespaces} empty: every namespace. */
	public Topology topology(Collection<String> namespaces) {
		Set<String> nsFilter = new HashSet<>(namespaces);
		List<Pod> allPods = client.pods().inAnyNamespace().list().getItems();
		List<io.fabric8.kubernetes.api.model.Service> allServices = client.services().inAnyNamespace().list().getItems();
		List<Pod> pods = inNs(allPods, nsFilter);

		Graph g = new Graph();

		// Pods and the app each belongs to.
		Map<String, String> appOfPod = new HashMap<>();
		for (Pod p : pods) {
			String app = PodService.appOf(p, PodService.workloadOf(p)[1]);
			appOfPod.put(key(p.getMetadata()), app);
			var s = PodService.summarize(p);
			g.node("Pod", p.getMetadata(), app, null, s.status(),
					s.readyContainers() + "/" + s.totalContainers() + " ready" + (s.restarts() > 0 ? " · " + s.restarts() + " restarts" : ""));
		}

		// Workloads: Deployment → ReplicaSet → Pod, StatefulSet / DaemonSet → Pod.
		List<ReplicaSet> replicaSets = inNs(listOrEmpty("replicasets",
				() -> client.apps().replicaSets().inAnyNamespace().list().getItems()), nsFilter);
		for (Deployment d : inNs(listOrEmpty("deployments", () -> client.apps().deployments().inAnyNamespace().list().getItems()), nsFilter)) {
			int want = d.getSpec().getReplicas() == null ? 1 : d.getSpec().getReplicas();
			int ready = n(d.getStatus() == null ? null : d.getStatus().getReadyReplicas());
			g.node("Deployment", d.getMetadata(), appOfOwned(pods, appOfPod, d.getMetadata(), "Deployment"),
					readiness(ready, want), ready + "/" + want + " ready", "replicas " + want);
		}
		for (StatefulSet s : inNs(listOrEmpty("statefulsets", () -> client.apps().statefulSets().inAnyNamespace().list().getItems()), nsFilter)) {
			int want = s.getSpec().getReplicas() == null ? 1 : s.getSpec().getReplicas();
			int ready = n(s.getStatus() == null ? null : s.getStatus().getReadyReplicas());
			g.node("StatefulSet", s.getMetadata(), appOfOwned(pods, appOfPod, s.getMetadata(), "StatefulSet"),
					readiness(ready, want), ready + "/" + want + " ready", "replicas " + want);
		}
		for (DaemonSet d : inNs(listOrEmpty("daemonsets", () -> client.apps().daemonSets().inAnyNamespace().list().getItems()), nsFilter)) {
			int want = d.getStatus() == null ? 0 : n(d.getStatus().getDesiredNumberScheduled());
			int ready = d.getStatus() == null ? 0 : n(d.getStatus().getNumberReady());
			g.node("DaemonSet", d.getMetadata(), appOfOwned(pods, appOfPod, d.getMetadata(), "DaemonSet"),
					readiness(ready, want), ready + "/" + want + " ready", "one per node");
		}
		// Only the ReplicaSets still in use (old rollouts sit at 0 replicas forever).
		for (ReplicaSet rs : replicaSets) {
			int want = rs.getSpec().getReplicas() == null ? 0 : rs.getSpec().getReplicas();
			boolean hasPods = pods.stream().anyMatch(p -> ownedBy(p.getMetadata(), "ReplicaSet", rs.getMetadata().getName()));
			if (want == 0 && !hasPods) continue;
			int ready = n(rs.getStatus() == null ? null : rs.getStatus().getReadyReplicas());
			String app = appOfOwned(pods, appOfPod, rs.getMetadata(), "ReplicaSet");
			OwnerReference owner = controller(rs.getMetadata());
			if (owner != null && app.equals(rs.getMetadata().getName())) {
				// No pods to tell: the Deployment's app.
				String parent = g.id(owner.getKind(), rs.getMetadata().getNamespace(), owner.getName());
				if (g.nodes.containsKey(parent)) app = g.nodes.get(parent).app();
			}
			g.node("ReplicaSet", rs.getMetadata(), app, readiness(ready, want), ready + "/" + want + " ready", null);
			if (owner != null) g.edge(owner.getKind(), rs.getMetadata().getNamespace(), owner.getName(), "ReplicaSet",
					rs.getMetadata().getNamespace(), rs.getMetadata().getName(), "owns", null);
		}
		for (Pod p : pods) {
			OwnerReference owner = controller(p.getMetadata());
			if (owner != null) g.edge(owner.getKind(), p.getMetadata().getNamespace(), owner.getName(), "Pod",
					p.getMetadata().getNamespace(), p.getMetadata().getName(), "owns", null);
		}

		// Services → the pods their selector matches.
		for (var svc : inNs(allServices, nsFilter)) {
			Map<String, String> selector = svc.getSpec() == null ? null : svc.getSpec().getSelector();
			String ns = svc.getMetadata().getNamespace();
			List<Pod> selected = selector == null || selector.isEmpty() ? List.of()
					: pods.stream().filter(p -> ns.equals(p.getMetadata().getNamespace()) && matches(p, selector)).toList();
			long ready = selected.stream().filter(TopologyService::podReady).count();
			String app = selected.isEmpty() ? svc.getMetadata().getName() : appOfPod.get(key(selected.get(0).getMetadata()));
			g.node("Service", svc.getMetadata(), app,
					selected.isEmpty() ? "idle" : ready == 0 ? "bad" : ready < selected.size() ? "warn" : "ok",
					serviceStatus(svc), selected.isEmpty() ? "selects no pods" : ready + "/" + selected.size() + " pods ready");
			for (Pod p : selected) g.edge("Service", ns, svc.getMetadata().getName(), "Pod", ns, p.getMetadata().getName(), "selects", null);
		}

		// Ingresses → Services.
		for (Ingress ing : inNs(listOrEmpty("ingresses", () -> client.network().v1().ingresses().inAnyNamespace().list().getItems()), nsFilter)) {
			String ns = ing.getMetadata().getNamespace();
			Set<String> backends = new LinkedHashSet<>();
			Set<String> hosts = new LinkedHashSet<>();
			var spec = ing.getSpec();
			if (spec != null) {
				if (spec.getDefaultBackend() != null && spec.getDefaultBackend().getService() != null)
					backends.add(spec.getDefaultBackend().getService().getName());
				for (var rule : PodService.safe(spec.getRules())) {
					if (rule.getHost() != null) hosts.add(rule.getHost());
					if (rule.getHttp() == null) continue;
					for (var path : PodService.safe(rule.getHttp().getPaths())) {
						if (path.getBackend() != null && path.getBackend().getService() != null)
							backends.add(path.getBackend().getService().getName());
					}
				}
			}
			String app = backends.stream().map(b -> g.nodes.get(g.id("Service", ns, b))).filter(Objects::nonNull)
					.map(TopologyNode::app).findFirst().orElse(ing.getMetadata().getName());
			g.node("Ingress", ing.getMetadata(), app, "ok", hosts.isEmpty() ? "any host" : String.join(", ", hosts), null);
			for (String b : backends) g.edge("Ingress", ns, ing.getMetadata().getName(), "Service", ns, b, "routes", null);
		}

		// Pods → the ConfigMaps, Secrets and PVCs they use (names from the pod spec only).
		Map<String, PersistentVolumeClaim> pvcs = new HashMap<>();
		for (var pvc : inNs(listOrEmpty("persistentvolumeclaims",
				() -> client.persistentVolumeClaims().inAnyNamespace().list().getItems()), nsFilter)) {
			pvcs.put(key(pvc.getMetadata()), pvc);
		}
		for (Pod p : pods) {
			String ns = p.getMetadata().getNamespace();
			String podName = p.getMetadata().getName();
			String app = appOfPod.get(key(p.getMetadata()));
			Map<String, String> configMaps = new TreeMap<>();
			Map<String, String> secrets = new TreeMap<>();
			for (var v : PodService.safe(p.getSpec().getVolumes())) {
				if (v.getConfigMap() != null) configMaps.putIfAbsent(v.getConfigMap().getName(), "volume " + v.getName());
				if (v.getSecret() != null) secrets.putIfAbsent(v.getSecret().getSecretName(), "volume " + v.getName());
				if (v.getProjected() != null) {
					for (var src : PodService.safe(v.getProjected().getSources())) {
						if (src.getConfigMap() != null) configMaps.putIfAbsent(src.getConfigMap().getName(), "volume " + v.getName());
						if (src.getSecret() != null) secrets.putIfAbsent(src.getSecret().getName(), "volume " + v.getName());
					}
				}
				if (v.getPersistentVolumeClaim() != null) {
					String claim = v.getPersistentVolumeClaim().getClaimName();
					var pvc = pvcs.get(ns + "/" + claim);
					String phase = pvc == null || pvc.getStatus() == null ? "unknown" : pvc.getStatus().getPhase();
					String size = pvc == null || pvc.getSpec().getResources() == null || pvc.getSpec().getResources().getRequests() == null
							? null : String.valueOf(pvc.getSpec().getResources().getRequests().get("storage"));
					g.nodeIfAbsent("PersistentVolumeClaim", ns, claim, app,
							"Bound".equals(phase) ? "ok" : "Lost".equals(phase) ? "bad" : "warn", phase, size);
					g.edge("Pod", ns, podName, "PersistentVolumeClaim", ns, claim, "mounts", "volume " + v.getName());
				}
			}
			PodService.allContainers(p).forEach(c -> {
				for (var from : PodService.safe(c.getEnvFrom())) {
					if (from.getConfigMapRef() != null) configMaps.putIfAbsent(from.getConfigMapRef().getName(), "envFrom");
					if (from.getSecretRef() != null) secrets.putIfAbsent(from.getSecretRef().getName(), "envFrom");
				}
				for (var e : PodService.safe(c.getEnv())) {
					if (e.getValueFrom() == null) continue;
					if (e.getValueFrom().getConfigMapKeyRef() != null)
						configMaps.putIfAbsent(e.getValueFrom().getConfigMapKeyRef().getName(), "env " + e.getName());
					if (e.getValueFrom().getSecretKeyRef() != null)
						secrets.putIfAbsent(e.getValueFrom().getSecretKeyRef().getName(), "env " + e.getName());
				}
			});
			configMaps.forEach((name, via) -> {
				if (name == null || SKIP_CONFIGMAPS.contains(name)) return;
				g.nodeIfAbsent("ConfigMap", ns, name, app, "idle", null, null);
				g.edge("Pod", ns, podName, "ConfigMap", ns, name, "uses", via);
			});
			secrets.forEach((name, via) -> {
				if (name == null) return;
				g.nodeIfAbsent("Secret", ns, name, app, "idle", null, null);
				g.edge("Pod", ns, podName, "Secret", ns, name, "uses", via);
			});
		}

		// Apps → the Services they are configured to reach (Services outside the selection are added, marked outside).
		Map<String, String> workloadOfApp = new HashMap<>();
		for (TopologyNode n : g.nodes.values()) {
			if (Set.of("Deployment", "StatefulSet", "DaemonSet").contains(n.kind()))
				workloadOfApp.putIfAbsent(n.namespace() + "/" + n.app(), n.id());
		}
		Map<String, io.fabric8.kubernetes.api.model.Service> serviceByKey = new HashMap<>();
		for (var svc : allServices) serviceByKey.put(key(svc.getMetadata()), svc);
		for (Connection c : connections.connections()) {
			String from = workloadOfApp.get(c.fromNamespace() + "/" + c.fromApp());
			if (from == null) continue;
			for (String s : c.services()) {
				int dot = s.lastIndexOf('.');
				String svcName = s.substring(0, dot);
				String svcNs = s.substring(dot + 1);
				String to = g.id("Service", svcNs, svcName);
				if (!g.nodes.containsKey(to)) {
					var svc = serviceByKey.get(svcNs + "/" + svcName);
					if (svc == null) continue;
					g.nodes.put(to, new TopologyNode(to, "Service", svcNs, svcName, c.toApp(), "idle", serviceStatus(svc), null, true));
				}
				String label = String.join(", ", c.via());
				g.edges.add(new TopologyEdge(from, to, "connects", label));
			}
		}
		return new Topology(List.copyOf(g.nodes.values()), List.copyOf(new LinkedHashSet<>(g.edges)));
	}

	// ---- helpers ---------------------------------------------------------------------------------

	private static final class Graph {
		final Map<String, TopologyNode> nodes = new LinkedHashMap<>();
		final List<TopologyEdge> edges = new ArrayList<>();

		String id(String kind, String ns, String name) {
			return kind + "/" + ns + "/" + name;
		}

		void node(String kind, ObjectMeta meta, String app, String health, String status, String detail) {
			String id = id(kind, meta.getNamespace(), meta.getName());
			nodes.put(id, new TopologyNode(id, kind, meta.getNamespace(), meta.getName(), app, health, status, detail, false));
		}

		void nodeIfAbsent(String kind, String ns, String name, String app, String health, String status, String detail) {
			String id = id(kind, ns, name);
			nodes.putIfAbsent(id, new TopologyNode(id, kind, ns, name, app, health, status, detail, false));
		}

		/** Only between resources that are both in the view. */
		void edge(String fromKind, String fromNs, String fromName, String toKind, String toNs, String toName, String type, String label) {
			String from = id(fromKind, fromNs, fromName);
			String to = id(toKind, toNs, toName);
			if (nodes.containsKey(from) && nodes.containsKey(to)) edges.add(new TopologyEdge(from, to, type, label));
		}
	}

	private <T> List<T> listOrEmpty(String what, Supplier<List<T>> list) {
		try {
			return list.get();
		} catch (KubernetesClientException e) {
			log.debug("topology: cannot list {}: {}", what, e.getMessage());
			return List.of();
		}
	}

	private static <T extends HasMetadata> List<T> inNs(List<T> items, Set<String> namespaces) {
		if (namespaces.isEmpty()) return items;
		return items.stream().filter(i -> namespaces.contains(i.getMetadata().getNamespace())).toList();
	}

	private static String key(ObjectMeta m) {
		return m.getNamespace() + "/" + m.getName();
	}

	private static int n(Integer i) {
		return i == null ? 0 : i;
	}

	private static String readiness(int ready, int want) {
		if (want == 0) return "idle";
		return ready >= want ? "ok" : ready == 0 ? "bad" : "warn";
	}

	private static OwnerReference controller(ObjectMeta m) {
		var owners = PodService.safe(m.getOwnerReferences());
		return owners.stream().filter(o -> Boolean.TRUE.equals(o.getController())).findFirst()
				.orElse(owners.isEmpty() ? null : owners.get(0));
	}

	private static boolean ownedBy(ObjectMeta m, String kind, String name) {
		OwnerReference o = controller(m);
		return o != null && kind.equals(o.getKind()) && name.equals(o.getName());
	}

	/** The app of the pods a workload owns (directly or, for a Deployment, through its ReplicaSets); else its name. */
	private static String appOfOwned(List<Pod> pods, Map<String, String> appOfPod, ObjectMeta owner, String kind) {
		for (Pod p : pods) {
			if (!owner.getNamespace().equals(p.getMetadata().getNamespace())) continue;
			String[] w = PodService.workloadOf(p);
			boolean mine = ownedBy(p.getMetadata(), kind, owner.getName())
					|| (kind.equals(w[0]) && owner.getName().equals(w[1]));
			if (mine) return appOfPod.get(key(p.getMetadata()));
		}
		Map<String, String> labels = owner.getLabels();
		if (labels != null) {
			for (String l : List.of("app.kubernetes.io/name", "app", "k8s-app")) if (labels.get(l) != null) return labels.get(l);
		}
		return owner.getName();
	}

	private static boolean matches(Pod p, Map<String, String> selector) {
		var labels = p.getMetadata().getLabels();
		return labels != null && labels.entrySet().containsAll(selector.entrySet());
	}

	private static boolean podReady(Pod p) {
		return p.getStatus() != null && PodService.safe(p.getStatus().getConditions()).stream()
				.anyMatch(c -> "Ready".equals(c.getType()) && "True".equals(c.getStatus()));
	}

	private static String serviceStatus(io.fabric8.kubernetes.api.model.Service svc) {
		var spec = svc.getSpec();
		if (spec == null) return null;
		String ports = PodService.safe(spec.getPorts()).stream().map(p -> String.valueOf(p.getPort()))
				.reduce((a, b) -> a + "," + b).orElse("");
		String ip = "None".equals(spec.getClusterIP()) ? "headless" : spec.getType();
		return ports.isEmpty() ? ip : ip + " :" + ports;
	}
}
