package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import dev.redskull.dto.Dtos;
import dev.redskull.dto.Dtos.*;
import dev.redskull.security.Roles;
import io.fabric8.kubernetes.api.model.*;
import io.fabric8.kubernetes.client.KubernetesClient;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.stream.Stream;

@Service
public class PodService {

	private final KubernetesClient client;
	private final RedSkullProperties props;

	public PodService(KubernetesClient client, RedSkullProperties props) {
		this.client = client;
		this.props = props;
	}

	public ClusterInfo clusterInfo() {
		var cfg = client.getConfiguration();
		String context = cfg.getCurrentContext() != null ? cfg.getCurrentContext().getName() : "in-cluster";
		String version;
		try {
			var v = client.getKubernetesVersion();
			version = v != null ? v.getGitVersion() : "unknown";
		} catch (RuntimeException e) {
			version = "unreachable";
		}
		int nodes;
		try {
			nodes = client.nodes().list().getItems().size();
		} catch (RuntimeException e) {
			nodes = -1; // no RBAC to list nodes
		}
		boolean inCluster = cfg.getCurrentContext() == null && System.getenv("KUBERNETES_SERVICE_HOST") != null;
		boolean admin = Roles.currentUserIsAdmin();
		return new ClusterInfo(context, cfg.getMasterUrl(), version, nodes, inCluster,
				props.allowSecretReveal() && admin, props.allowExec() && admin, props.allowActions() && admin,
				props.defaultNamespaces());
	}

	public List<NamespaceInfo> namespaces() {
		return client.namespaces().list().getItems().stream()
				.map(ns -> {
					Map<String, String> labels = ns.getMetadata().getLabels() != null ? ns.getMetadata().getLabels() : Map.of();
					return new NamespaceInfo(ns.getMetadata().getName(),
							ns.getStatus() != null ? ns.getStatus().getPhase() : null,
							ns.getMetadata().getCreationTimestamp(), labels.get("group"), labels.get("env"));
				})
				.sorted(Comparator.comparing(NamespaceInfo::name))
				.toList();
	}

	/** @param namespace a namespace name, or null/blank for all namespaces */
	public List<PodSummary> pods(String namespace) {
		List<Pod> items = (namespace == null || namespace.isBlank())
				? client.pods().inAnyNamespace().list().getItems()
				: client.pods().inNamespace(namespace).list().getItems();
		return items.stream()
				.map(PodService::summarize)
				.sorted(Comparator.comparing(PodSummary::namespace).thenComparing(PodSummary::name))
				.toList();
	}

	public Pod getPod(String namespace, String name) {
		Pod pod = client.pods().inNamespace(namespace).withName(name).get();
		if (pod == null) {
			throw new NotFoundException("Pod %s/%s not found".formatted(namespace, name));
		}
		return pod;
	}

	public Container getContainer(Pod pod, String container) {
		return allContainers(pod)
				.filter(c -> c.getName().equals(container))
				.findFirst()
				.orElseThrow(() -> new NotFoundException(
						"Container %s not found in pod %s".formatted(container, pod.getMetadata().getName())));
	}

	public PodDetail detail(String namespace, String name) {
		Pod pod = getPod(namespace, name);
		var spec = pod.getSpec();
		var status = pod.getStatus();
		var meta = pod.getMetadata();

		Map<String, ContainerStatus> statuses = new HashMap<>();
		Stream.concat(safe(status.getInitContainerStatuses()).stream(), safe(status.getContainerStatuses()).stream())
				.forEach(cs -> statuses.put(cs.getName(), cs));
		Set<String> initNames = new HashSet<>();
		safe(spec.getInitContainers()).forEach(c -> initNames.add(c.getName()));
		Set<String> sidecars = sidecarNames(pod);

		List<ContainerDetail> containers = allContainers(pod).map(c -> {
			ContainerStatus cs = statuses.get(c.getName());
			StateInfo st = stateOf(cs == null ? null : cs.getState());
			StateInfo last = stateOf(cs == null ? null : cs.getLastState());
			Integer lastExit = cs != null && cs.getLastState() != null && cs.getLastState().getTerminated() != null
					? cs.getLastState().getTerminated().getExitCode() : null;
			String lastFinished = cs != null && cs.getLastState() != null && cs.getLastState().getTerminated() != null
					? cs.getLastState().getTerminated().getFinishedAt() : null;
			var res = c.getResources();
			return new ContainerDetail(c.getName(), c.getImage(), cs == null ? null : cs.getImageID(),
					initNames.contains(c.getName()) && !sidecars.contains(c.getName()), sidecars.contains(c.getName()),
					cs != null && Boolean.TRUE.equals(cs.getReady()),
					cs == null || cs.getRestartCount() == null ? 0 : cs.getRestartCount(),
					st.state, st.reason, st.message, st.startedAt,
					"unknown".equals(last.state) ? null : last.state,
					last.reason, lastExit, lastFinished,
					safe(c.getPorts()).stream()
							.map(p -> new PortInfo(p.getName(), p.getContainerPort(), p.getProtocol())).toList(),
					quantities(res == null ? null : res.getRequests()),
					quantities(res == null ? null : res.getLimits()),
					safe(c.getCommand()), safe(c.getArgs()));
		}).toList();

		List<Dtos.PodCondition> conditions = safe(status.getConditions()).stream()
				.map(c -> new Dtos.PodCondition(c.getType(), c.getStatus(), c.getReason(), c.getMessage(),
						c.getLastTransitionTime()))
				.toList();
		List<String> owners = safe(meta.getOwnerReferences()).stream()
				.map(o -> o.getKind() + "/" + o.getName()).toList();

		return new PodDetail(summarize(pod), spec.getServiceAccountName(), status.getQosClass(), status.getHostIP(),
				spec.getRestartPolicy(), sorted(meta.getLabels()), sorted(meta.getAnnotations()), owners, conditions,
				containers);
	}

	public List<EventInfo> events(String namespace, String name) {
		Pod pod = getPod(namespace, name);
		return client.v1().events().inNamespace(namespace)
				.withField("involvedObject.uid", pod.getMetadata().getUid())
				.list().getItems().stream()
				.map(e -> new EventInfo(e.getType(), e.getReason(), e.getMessage(),
						e.getCount() == null ? 1 : e.getCount(),
						firstNonNull(e.getFirstTimestamp(), e.getEventTime() == null ? null : e.getEventTime().getTime()),
						firstNonNull(e.getLastTimestamp(), e.getFirstTimestamp(),
								e.getEventTime() == null ? null : e.getEventTime().getTime()),
						e.getSource() == null ? e.getReportingComponent() : e.getSource().getComponent()))
				.sorted(Comparator.comparing(EventInfo::lastSeen, Comparator.nullsFirst(Comparator.naturalOrder()))
						.reversed())
				.toList();
	}

	// ---- helpers ---------------------------------------------------------------------------------

	static Stream<Container> allContainers(Pod pod) {
		return Stream.concat(safe(pod.getSpec().getInitContainers()).stream(),
				safe(pod.getSpec().getContainers()).stream());
	}

	/** Init containers with {@code restartPolicy: Always}: native sidecars, running beside the app's containers. */
	static Set<String> sidecarNames(Pod pod) {
		Set<String> names = new HashSet<>();
		for (var c : safe(pod.getSpec().getInitContainers())) {
			if ("Always".equals(c.getRestartPolicy())) names.add(c.getName());
		}
		return names;
	}

	static PodSummary summarize(Pod pod) {
		var status = pod.getStatus();
		List<ContainerStatus> main = safe(status.getContainerStatuses());
		List<ContainerStatus> init = safe(status.getInitContainerStatuses());
		Set<String> sidecars = sidecarNames(pod);
		Map<String, String> images = new HashMap<>();
		allContainers(pod).forEach(c -> images.put(c.getName(), c.getImage()));

		List<ContainerSummary> containers = new ArrayList<>();
		for (var c : safe(pod.getSpec().getInitContainers())) {
			boolean sidecar = sidecars.contains(c.getName());
			containers.add(containerSummary(c.getName(), images.get(c.getName()), find(init, c.getName()), !sidecar, sidecar));
		}
		for (var c : safe(pod.getSpec().getContainers())) {
			containers.add(containerSummary(c.getName(), images.get(c.getName()), find(main, c.getName()), false, false));
		}
		// Like kubectl's READY column: the app's containers and the sidecars, not the one-shot init containers.
		List<ContainerStatus> counted = new ArrayList<>(main);
		init.stream().filter(cs -> sidecars.contains(cs.getName())).forEach(counted::add);
		int ready = (int) counted.stream().filter(cs -> Boolean.TRUE.equals(cs.getReady())).count();
		int restarts = counted.stream().mapToInt(cs -> cs.getRestartCount() == null ? 0 : cs.getRestartCount()).sum();

		String[] workload = workloadOf(pod);
		String app = appOf(pod, workload[1]);
		return new PodSummary(pod.getMetadata().getNamespace(), pod.getMetadata().getName(), app, versionOf(pod, app),
				workload[0], workload[1], status.getPhase(), displayStatus(pod), ready,
				safe(pod.getSpec().getContainers()).size() + sidecars.size(), restarts, pod.getSpec().getNodeName(), status.getPodIP(),
				pod.getMetadata().getCreationTimestamp(), containers);
	}

	private static final List<String> APP_LABELS = List.of("app.kubernetes.io/name", "app", "k8s-app",
			"app.kubernetes.io/instance", "component");

	/** Application name used for grouping: well-known labels first, then the owning workload's name. */
	static String appOf(Pod pod, String workloadName) {
		Map<String, String> labels = pod.getMetadata().getLabels();
		if (labels != null) {
			for (String key : APP_LABELS) {
				String v = labels.get(key);
				if (v != null && !v.isBlank()) return v;
			}
		}
		return workloadName;
	}

	private static final List<String> VERSION_LABELS = List.of("app.kubernetes.io/version", "version");

	/**
	 * The version an app's pod runs: a version label if the pod has one, else the image tag of its main
	 * container (the one named after the app, else the first). {@code repo/app:1.4.2} gives {@code 1.4.2}, an
	 * untagged image {@code latest}, a digest-only image {@code @} and the first 12 hex digits.
	 */
	static String versionOf(Pod pod, String app) {
		Map<String, String> labels = pod.getMetadata().getLabels();
		if (labels != null) {
			for (String key : VERSION_LABELS) {
				String v = labels.get(key);
				if (v != null && !v.isBlank()) return v;
			}
		}
		List<Container> containers = safe(pod.getSpec().getContainers());
		if (containers.isEmpty()) return null;
		Container main = containers.stream().filter(c -> c.getName().equals(app)).findFirst().orElse(containers.get(0));
		return imageTag(main.getImage());
	}

	static String imageTag(String image) {
		if (image == null || image.isBlank()) return null;
		String ref = image;
		String digest = null;
		int at = ref.indexOf('@');
		if (at >= 0) {
			digest = ref.substring(at + 1);
			ref = ref.substring(0, at);
		}
		int colon = ref.lastIndexOf(':');
		if (colon > ref.lastIndexOf('/')) return ref.substring(colon + 1);
		if (digest != null) {
			String hex = digest.contains(":") ? digest.substring(digest.indexOf(':') + 1) : digest;
			return "@" + hex.substring(0, Math.min(12, hex.length()));
		}
		return "latest";
	}

	/**
	 * {kind, name} of the top-level controller. A ReplicaSet created by a Deployment is reported as the
	 * Deployment (its name minus the pod-template-hash); pods owned by a Node are static pods.
	 */
	static String[] workloadOf(Pod pod) {
		var owners = safe(pod.getMetadata().getOwnerReferences());
		var owner = owners.stream().filter(o -> Boolean.TRUE.equals(o.getController())).findFirst()
				.orElse(owners.isEmpty() ? null : owners.get(0));
		if (owner == null) return new String[] {"Pod", pod.getMetadata().getName()};
		String kind = owner.getKind();
		String name = owner.getName();
		Map<String, String> labels = pod.getMetadata().getLabels();
		String hash = labels == null ? null : labels.get("pod-template-hash");
		if ("ReplicaSet".equals(kind) && hash != null && name.endsWith("-" + hash)) {
			return new String[] {"Deployment", name.substring(0, name.length() - hash.length() - 1)};
		}
		if ("Job".equals(kind) && name.matches(".+-\\d{8,}")) {
			return new String[] {"CronJob", name.substring(0, name.lastIndexOf('-'))};
		}
		if ("Node".equals(kind)) return new String[] {"Static", pod.getMetadata().getName()};
		return new String[] {kind, name};
	}

	/** Approximates the STATUS column of `kubectl get pods`. */
	static String displayStatus(Pod pod) {
		var status = pod.getStatus();
		if (pod.getMetadata().getDeletionTimestamp() != null) {
			return "Terminating";
		}
		if (status.getReason() != null) {
			return status.getReason(); // e.g. Evicted
		}
		Set<String> sidecars = sidecarNames(pod);
		for (var cs : safe(status.getInitContainerStatuses())) {
			var s = cs.getState();
			if (s == null) continue;
			// A sidecar never finishes: once it has started, the pod is past it (kubectl does the same).
			if (sidecars.contains(cs.getName()) && Boolean.TRUE.equals(cs.getStarted())) continue;
			if (s.getTerminated() != null && s.getTerminated().getExitCode() == 0) continue;
			if (s.getTerminated() != null) return "Init:" + Objects.requireNonNullElse(s.getTerminated().getReason(), "Error");
			if (s.getWaiting() != null && s.getWaiting().getReason() != null
					&& !"PodInitializing".equals(s.getWaiting().getReason())) {
				return "Init:" + s.getWaiting().getReason();
			}
			return "Init";
		}
		String result = status.getPhase();
		for (var cs : safe(status.getContainerStatuses())) {
			var s = cs.getState();
			if (s == null) continue;
			if (s.getWaiting() != null && s.getWaiting().getReason() != null) {
				return s.getWaiting().getReason(); // CrashLoopBackOff, ImagePullBackOff, ContainerCreating...
			}
			if (s.getTerminated() != null) {
				result = Objects.requireNonNullElse(s.getTerminated().getReason(), "Terminated");
			}
		}
		return result;
	}

	private static ContainerSummary containerSummary(String name, String image, ContainerStatus cs, boolean init,
			boolean sidecar) {
		StateInfo st = stateOf(cs == null ? null : cs.getState());
		return new ContainerSummary(name, image, cs != null && Boolean.TRUE.equals(cs.getReady()),
				cs == null || cs.getRestartCount() == null ? 0 : cs.getRestartCount(), st.state, st.reason, init, sidecar);
	}

	private record StateInfo(String state, String reason, String message, String startedAt) {
	}

	private static StateInfo stateOf(ContainerState s) {
		if (s == null) return new StateInfo("unknown", null, null, null);
		if (s.getRunning() != null) return new StateInfo("running", null, null, s.getRunning().getStartedAt());
		if (s.getWaiting() != null)
			return new StateInfo("waiting", s.getWaiting().getReason(), s.getWaiting().getMessage(), null);
		if (s.getTerminated() != null) {
			var t = s.getTerminated();
			return new StateInfo("terminated", t.getReason(), t.getMessage(), t.getStartedAt());
		}
		return new StateInfo("unknown", null, null, null);
	}

	private static ContainerStatus find(List<ContainerStatus> list, String name) {
		return list.stream().filter(cs -> name.equals(cs.getName())).findFirst().orElse(null);
	}

	private static Map<String, String> quantities(Map<String, Quantity> q) {
		if (q == null) return Map.of();
		Map<String, String> out = new TreeMap<>();
		q.forEach((k, v) -> out.put(k, v.toString()));
		return out;
	}

	private static Map<String, String> sorted(Map<String, String> m) {
		return m == null ? Map.of() : new TreeMap<>(m);
	}

	@SafeVarargs
	private static <T> T firstNonNull(T... values) {
		for (T v : values) if (v != null) return v;
		return null;
	}

	static <T> List<T> safe(List<T> list) {
		return list == null ? List.of() : list;
	}
}
