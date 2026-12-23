package dev.redskull.api;

import dev.redskull.dto.Dtos.*;
import dev.redskull.service.ConnectionService;
import dev.redskull.service.EnvService;
import dev.redskull.service.LogService;
import dev.redskull.service.PodService;
import dev.redskull.service.PortService;
import dev.redskull.service.WorkloadService;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.util.List;

@RestController
@RequestMapping("/api")
public class PodController {

	private final PodService pods;
	private final EnvService env;
	private final LogService logs;
	private final ConnectionService connections;
	private final WorkloadService workloads;
	private final PortService ports;

	public PodController(PodService pods, EnvService env, LogService logs, ConnectionService connections,
			WorkloadService workloads, PortService ports) {
		this.pods = pods;
		this.env = env;
		this.logs = logs;
		this.connections = connections;
		this.workloads = workloads;
		this.ports = ports;
	}

	@GetMapping("/cluster")
	public ClusterInfo cluster() {
		return pods.clusterInfo();
	}

	@GetMapping("/namespaces")
	public List<NamespaceInfo> namespaces() {
		return pods.namespaces();
	}

	/** {@code namespace} omitted = all namespaces. */
	@GetMapping("/pods")
	public List<PodSummary> pods(@RequestParam(required = false) String namespace) {
		return pods.pods(namespace);
	}

	/** App-to-app connections found in env vars and ConfigMaps (all namespaces), for the Map view. */
	@GetMapping("/connections")
	public List<Connection> connections() {
		return connections.connections();
	}

	/** The list's Port column: main apps with a known local port. */
	@GetMapping("/ports")
	public List<PortForward> ports() {
		return ports.forwards();
	}

	@GetMapping("/namespaces/{ns}/pods/{pod}")
	public PodDetail pod(@PathVariable String ns, @PathVariable String pod) {
		return pods.detail(ns, pod);
	}

	/* ---- Write actions: ADMIN-only, need redskull.allow-actions, audited (WorkloadService). ---- */

	@DeleteMapping("/namespaces/{ns}/pods/{pod}")
	public ResponseEntity<Void> deletePod(@PathVariable String ns, @PathVariable String pod) {
		workloads.deletePod(ns, pod);
		return ResponseEntity.noContent().build();
	}

	/** Deployments and StatefulSets at 0 replicas (no pods, so not in /pods). */
	@GetMapping("/scaled-down")
	public List<ScaledDown> scaledDown() {
		return workloads.scaledDown();
	}

	/** Restart one pod: delete it so its controller replaces it (refused without a controller). */
	@PostMapping("/namespaces/{ns}/pods/{pod}/restart")
	public ResponseEntity<Void> restartPod(@PathVariable String ns, @PathVariable String pod) {
		workloads.restartPod(ns, pod);
		return ResponseEntity.noContent().build();
	}

	/** Per namespace: running and paused Deployments / StatefulSets, and why it can't be paused (if so). */
	@GetMapping("/pause-states")
	public List<PauseState> pauseStates() {
		return workloads.pauseStates();
	}

	/** Scale every Deployment and StatefulSet of the namespace to 0, remembering their counts. */
	@PostMapping("/namespaces/{ns}/pause")
	public PauseResult pause(@PathVariable String ns) {
		return workloads.pause(ns);
	}

	/** Bring back what Pause scaled to 0. */
	@PostMapping("/namespaces/{ns}/resume")
	public PauseResult resume(@PathVariable String ns) {
		return workloads.resume(ns);
	}

	@GetMapping("/namespaces/{ns}/workloads/{kind}/{name}")
	public WorkloadInfo workload(@PathVariable String ns, @PathVariable String kind, @PathVariable String name) {
		return workloads.workload(ns, kind, name);
	}

	@PostMapping("/namespaces/{ns}/workloads/{kind}/{name}/restart")
	public WorkloadInfo restart(@PathVariable String ns, @PathVariable String kind, @PathVariable String name) {
		workloads.restart(ns, kind, name);
		return workloads.workload(ns, kind, name);
	}

	/** A Deployment's revisions (its ReplicaSets), newest first. */
	@GetMapping("/namespaces/{ns}/workloads/{kind}/{name}/history")
	public List<Revision> history(@PathVariable String ns, @PathVariable String kind, @PathVariable String name) {
		return workloads.history(ns, kind, name);
	}

	/** Like {@code kubectl rollout undo}: back to the given revision, or the one before the current. */
	@PostMapping("/namespaces/{ns}/workloads/{kind}/{name}/rollback")
	public WorkloadInfo rollback(@PathVariable String ns, @PathVariable String kind, @PathVariable String name,
			@RequestBody(required = false) RollbackRequest body) {
		workloads.rollback(ns, kind, name, body == null ? null : body.revision());
		return workloads.workload(ns, kind, name);
	}

	@PutMapping("/namespaces/{ns}/workloads/{kind}/{name}/scale")
	public WorkloadInfo scale(@PathVariable String ns, @PathVariable String kind, @PathVariable String name,
			@RequestBody ScaleRequest body) {
		workloads.scale(ns, kind, name, body.replicas());
		return workloads.workload(ns, kind, name);
	}

	@GetMapping("/namespaces/{ns}/pods/{pod}/events")
	public List<EventInfo> events(@PathVariable String ns, @PathVariable String pod) {
		return pods.events(ns, pod);
	}

	@GetMapping("/namespaces/{ns}/pods/{pod}/containers/{container}/env")
	public EnvResponse env(@PathVariable String ns, @PathVariable String pod, @PathVariable String container,
			@RequestParam(defaultValue = "spec") String mode, @RequestParam(defaultValue = "false") boolean reveal) {
		return "runtime".equals(mode) ? env.runtimeEnv(ns, pod, container, reveal)
				: env.specEnv(ns, pod, container, reveal);
	}

	@GetMapping(value = "/namespaces/{ns}/pods/{pod}/containers/{container}/logs",
			produces = MediaType.TEXT_PLAIN_VALUE)
	public String logs(@PathVariable String ns, @PathVariable String pod, @PathVariable String container,
			@RequestParam(defaultValue = "500") int tail, @RequestParam(defaultValue = "false") boolean previous,
			@RequestParam(defaultValue = "false") boolean timestamps) {
		return logs.logs(ns, pod, container, tail, previous, timestamps);
	}

	@GetMapping(value = "/namespaces/{ns}/pods/{pod}/containers/{container}/logs/stream",
			produces = MediaType.TEXT_EVENT_STREAM_VALUE)
	public SseEmitter stream(@PathVariable String ns, @PathVariable String pod, @PathVariable String container,
			@RequestParam(defaultValue = "500") int tail, @RequestParam(defaultValue = "false") boolean timestamps) {
		return logs.stream(ns, pod, container, tail, timestamps);
	}
}
