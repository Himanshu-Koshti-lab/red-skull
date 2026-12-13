package dev.redskull.dto;

import java.util.List;
import java.util.Map;

public final class Dtos {
	private Dtos() {
	}

	/** {@code defaultNamespaces}: selected when the URL names none (empty = all). */
	public record ClusterInfo(String context, String server, String version, int nodes, boolean inCluster,
			boolean allowSecretReveal, boolean allowExec, boolean allowActions, List<String> defaultNamespaces) {
	}

	/**
	 * One port of a Service, for the Ports view. {@code localPort}: where {@code kubectl port-forward} puts it on
	 * your machine; {@code localPortSource}: annotation ({@code redskull.dev/local-port}), config
	 * ({@code redskull.local-ports}) or suggested (the port itself from 1024 up, else 8000 + port).
	 */
	public record ServicePort(String name, int port, String targetPort, String protocol, Integer nodePort, int localPort,
			String localPortSource) {
	}

	/** A Service with the app it selects and its ports. {@code ready}/{@code pods}: the pods it selects. */
	public record PortEntry(String namespace, String app, String service, String type, String clusterIp, int ready,
			int pods, List<ServicePort> ports) {
	}

	/** {@code group} and {@code env}: the namespace's labels of those names (infra-dev: infra / dev), or null. */
	public record NamespaceInfo(String name, String phase, String createdAt, String group, String env) {
	}

	/**
	 * {@code init}: a one-shot init container. {@code sidecar}: an init container with {@code restartPolicy: Always}
	 * (Kubernetes native sidecar), which runs for the pod's whole life like a normal container.
	 */
	public record ContainerSummary(String name, String image, boolean ready, int restarts, String state,
			String reason, boolean init, boolean sidecar) {
	}

	/** {@code version}: the app version this pod runs (version label, else the main container's image tag). */
	public record PodSummary(String namespace, String name, String app, String version, String workloadKind,
			String workloadName, String phase, String status, int readyContainers,
			int totalContainers, int restarts, String node, String podIp, String createdAt,
			List<ContainerSummary> containers) {
	}

	/**
	 * {@code fromApp} is configured to reach {@code toApp}: {@code services} it names ("svc.ns"), and {@code via},
	 * where the reference was found (env var name or ConfigMap key; never the value).
	 */
	/**
	 * {@code sidecars}: native sidecar containers of {@code fromApp}'s pods whose config holds the reference.
	 * {@code direct}: the app's own containers (or its pod's ConfigMap volumes) hold it too; false when only a sidecar does.
	 */
	public record Connection(String fromNamespace, String fromApp, String toNamespace, String toApp,
			List<String> services, List<String> via, List<String> sidecars, boolean direct) {
	}

	/**
	 * The graph view's resources: Ingresses, Services, workloads, ReplicaSets, Pods, ConfigMaps, Secrets, PVCs.
	 * {@code id} is "Kind/namespace/name". {@code app}: the app it belongs to (one card per app in the view).
	 * {@code health}: ok, warn, bad or idle; null for pods (the view takes theirs from the pod list).
	 * {@code outside}: a Service outside the selected namespaces that an app here is configured to reach.
	 */
	public record TopologyNode(String id, String kind, String namespace, String name, String app, String health,
			String status, String detail, boolean outside) {
	}

	/**
	 * {@code type}: owns (workload → ReplicaSet → Pod), selects (Service → Pod), routes (Ingress → Service),
	 * uses / mounts (Pod → ConfigMap, Secret / PVC), connects (an app's workload → a Service it is configured to
	 * reach). {@code label}: where it was found (volume, env var or ConfigMap key name; never a value).
	 */
	public record TopologyEdge(String from, String to, String type, String label) {
	}

	public record Topology(List<TopologyNode> nodes, List<TopologyEdge> edges) {
	}

	public record PortInfo(String name, Integer containerPort, String protocol) {
	}

	public record ContainerDetail(String name, String image, String imageId, boolean init, boolean sidecar, boolean ready,
			int restarts, String state, String reason, String message, String startedAt, String lastState,
			String lastReason, Integer lastExitCode, String lastFinishedAt, List<PortInfo> ports,
			Map<String, String> requests, Map<String, String> limits, List<String> command, List<String> args) {
	}

	public record PodCondition(String type, String status, String reason, String message, String lastTransition) {
	}

	public record PodDetail(PodSummary summary, String serviceAccount, String qosClass, String hostIp,
			String restartPolicy, Map<String, String> labels, Map<String, String> annotations,
			List<String> owners, List<PodCondition> conditions, List<ContainerDetail> containers) {
	}

	public record EventInfo(String type, String reason, String message, int count, String firstSeen,
			String lastSeen, String source) {
	}

	/**
	 * @param source  literal | configMap | secret | field | resource | runtime
	 * @param ref     e.g. "configmap/app-config:LOG_LEVEL"
	 * @param masked  true when the value is hidden (secret without reveal)
	 */
	public record EnvVar(String name, String value, String source, String ref, boolean masked) {
	}

	public record EnvResponse(String container, String mode, List<EnvVar> vars, List<String> warnings) {
	}

	/**
	 * A Deployment, StatefulSet, DaemonSet or ReplicaSet as the actions see it: desired and current replicas,
	 * and which actions it supports ({@code canScale}: has a replica count; {@code canRestart}: has a pod template
	 * that a rollout restart can roll).
	 */
	public record WorkloadInfo(String namespace, String kind, String name, Integer replicas, int ready, int updated,
			int available, boolean canScale, boolean canRestart) {
	}

	/**
	 * A Deployment or StatefulSet scaled to 0 replicas: it has no pods, so without this it would vanish from the
	 * list and the graph. {@code app} and {@code version} come from its pod template, as they would from a pod.
	 */
	public record ScaledDown(String namespace, String kind, String name, String app, String version) {
	}

	/** Body of a scale request. */
	/**
	 * A namespace's Deployments and StatefulSets for pause / resume: {@code running} have replicas, {@code paused}
	 * were scaled to 0 by Pause and remember their count. {@code protectedReason}: why it can't be paused, or null.
	 */
	public record PauseState(String namespace, int running, int paused, String protectedReason) {
	}

	/** What a pause or resume changed: "Deployment/web 2→0", ... */
	public record PauseResult(String namespace, List<String> changed) {
	}

	public record ScaleRequest(int replicas) {
	}

	public record ErrorResponse(String error, String message) {
	}
}
