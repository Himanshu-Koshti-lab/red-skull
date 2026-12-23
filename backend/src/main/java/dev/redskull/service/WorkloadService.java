package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import dev.redskull.dto.Dtos.PauseResult;
import dev.redskull.dto.Dtos.PauseState;
import dev.redskull.dto.Dtos.Revision;
import dev.redskull.dto.Dtos.ScaledDown;
import dev.redskull.dto.Dtos.WorkloadInfo;
import dev.redskull.security.Roles;
import io.fabric8.kubernetes.api.model.HasMetadata;
import io.fabric8.kubernetes.api.model.ObjectMeta;
import io.fabric8.kubernetes.api.model.Pod;
import io.fabric8.kubernetes.api.model.PodBuilder;
import io.fabric8.kubernetes.api.model.PodSpec;
import io.fabric8.kubernetes.api.model.PodTemplateSpec;
import io.fabric8.kubernetes.api.model.PodTemplateSpecBuilder;
import io.fabric8.kubernetes.api.model.Container;
import io.fabric8.kubernetes.api.model.OwnerReference;
import io.fabric8.kubernetes.api.model.apps.DaemonSet;
import io.fabric8.kubernetes.api.model.apps.Deployment;
import io.fabric8.kubernetes.api.model.apps.DeploymentBuilder;
import io.fabric8.kubernetes.api.model.apps.ReplicaSet;
import io.fabric8.kubernetes.api.model.apps.StatefulSet;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.dsl.Resource;
import io.fabric8.kubernetes.client.dsl.base.PatchContext;
import io.fabric8.kubernetes.client.dsl.base.PatchType;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Supplier;

/**
 * The write actions: rollout restart of a workload, delete a pod, scale a workload, roll a Deployment back, pause /
 * resume a namespace.
 * ADMIN-only, and only while {@code redskull.allow-actions} is on. Each one is recorded by
 * {@link ActionAuditService}, failures included.
 */
@Service
public class WorkloadService {

	/** Upper bound for a scale request, so a typo can't ask for thousands of pods. */
	public static final int MAX_REPLICAS = 50;

	/** Set by Pause on each Deployment / StatefulSet it scales to 0: the replica count Resume brings back. */
	public static final String PAUSED_REPLICAS = "redskull.dev/paused-replicas";

	/** Kubernetes' own namespaces, never paused. */
	static final Set<String> SYSTEM_NAMESPACES = Set.of("kube-system", "kube-public", "kube-node-lease", "local-path-storage");

	/** Who did what, as {@code kubectl --record} wrote it; the controller copies it onto the ReplicaSet it makes. */
	public static final String CHANGE_CAUSE = "kubernetes.io/change-cause";
	static final String REVISION = "deployment.kubernetes.io/revision";

	private static final Path SA_NAMESPACE = Path.of("/var/run/secrets/kubernetes.io/serviceaccount/namespace");

	enum Kind {
		Deployment(true, true), StatefulSet(true, true), DaemonSet(false, true), ReplicaSet(true, false);

		final boolean canScale;
		final boolean canRestart;

		Kind(boolean canScale, boolean canRestart) {
			this.canScale = canScale;
			this.canRestart = canRestart;
		}

		static Kind parse(String kind) {
			for (Kind k : values()) if (k.name().equalsIgnoreCase(kind)) return k;
			throw new NotFoundException("Unsupported workload kind: " + kind
					+ " (Deployment, StatefulSet, DaemonSet or ReplicaSet)");
		}
	}

	private final KubernetesClient client;
	private final RedSkullProperties props;
	private final ActionAuditService audit;
	/** The namespace Red Skull runs in (with its database): pausing it would stop this console. */
	private final String home;

	@Autowired // two constructors: Spring must be told which one (the other is for tests)
	public WorkloadService(KubernetesClient client, RedSkullProperties props, ActionAuditService audit) {
		this(client, props, audit, homeNamespace());
	}

	WorkloadService(KubernetesClient client, RedSkullProperties props, ActionAuditService audit, String home) {
		this.client = client;
		this.props = props;
		this.audit = audit;
		this.home = home;
	}

	/** In the cluster: the service account's namespace. A local run sets POD_NAMESPACE (scripts/pgaas-db.sh). */
	private static String homeNamespace() {
		String env = System.getenv("POD_NAMESPACE");
		if (env != null && !env.isBlank()) return env.trim();
		try {
			return Files.exists(SA_NAMESPACE) ? Files.readString(SA_NAMESPACE).trim() : null;
		} catch (IOException e) {
			return null;
		}
	}

	public WorkloadInfo workload(String namespace, String kind, String name) {
		Kind k = Kind.parse(kind);
		HasMetadata w = resource(namespace, k, name).get();
		if (w == null) throw new NotFoundException(k + " " + namespace + "/" + name + " not found");
		return switch (w) {
			case Deployment d -> {
				var s = d.getStatus();
				yield new WorkloadInfo(namespace, k.name(), name, d.getSpec().getReplicas(), n(s == null ? null : s.getReadyReplicas()),
						n(s == null ? null : s.getUpdatedReplicas()), n(s == null ? null : s.getAvailableReplicas()), true, true);
			}
			case StatefulSet ss -> {
				var s = ss.getStatus();
				yield new WorkloadInfo(namespace, k.name(), name, ss.getSpec().getReplicas(), n(s == null ? null : s.getReadyReplicas()),
						n(s == null ? null : s.getUpdatedReplicas()), n(s == null ? null : s.getAvailableReplicas()), true, true);
			}
			case DaemonSet ds -> {
				var s = ds.getStatus();
				yield new WorkloadInfo(namespace, k.name(), name, s == null ? null : s.getDesiredNumberScheduled(),
						n(s == null ? null : s.getNumberReady()), n(s == null ? null : s.getUpdatedNumberScheduled()),
						n(s == null ? null : s.getNumberAvailable()), false, true);
			}
			case ReplicaSet rs -> {
				var s = rs.getStatus();
				yield new WorkloadInfo(namespace, k.name(), name, rs.getSpec().getReplicas(), n(s == null ? null : s.getReadyReplicas()),
						n(s == null ? null : s.getReplicas()), n(s == null ? null : s.getAvailableReplicas()), true, false);
			}
			default -> throw new IllegalStateException();
		};
	}

	/**
	 * Deployments and StatefulSets set to 0 replicas, all namespaces. Read-only, for every signed-in user: they have
	 * no pods, so the UI lists them from here (and offers Scale to ADMINs).
	 */
	public List<ScaledDown> scaledDown() {
		List<ScaledDown> out = new ArrayList<>();
		for (Deployment d : client.apps().deployments().inAnyNamespace().list().getItems()) {
			Integer r = d.getSpec() == null ? null : d.getSpec().getReplicas();
			if (r != null && r == 0) out.add(scaledDown(d.getMetadata(), Kind.Deployment, d.getSpec().getTemplate()));
		}
		for (StatefulSet s : client.apps().statefulSets().inAnyNamespace().list().getItems()) {
			Integer r = s.getSpec() == null ? null : s.getSpec().getReplicas();
			if (r != null && r == 0) out.add(scaledDown(s.getMetadata(), Kind.StatefulSet, s.getSpec().getTemplate()));
		}
		out.sort(Comparator.comparing(ScaledDown::namespace).thenComparing(ScaledDown::app).thenComparing(ScaledDown::name));
		return out;
	}

	/** App and version as a pod from this template would get them (same rules as {@link PodService}). */
	private static ScaledDown scaledDown(ObjectMeta meta, Kind kind, PodTemplateSpec template) {
		Pod pod = new PodBuilder()
				.withMetadata(template == null || template.getMetadata() == null ? new ObjectMeta() : template.getMetadata())
				.withSpec(template == null || template.getSpec() == null ? new PodSpec() : template.getSpec())
				.build();
		String app = PodService.appOf(pod, meta.getName());
		return new ScaledDown(meta.getNamespace(), kind.name(), meta.getName(), app, PodService.versionOf(pod, app));
	}

	/** Same as {@code kubectl rollout restart}: a new pod-template annotation, so the controller replaces the pods. */
	public void restart(String namespace, String kind, String name) {
		Kind k = Kind.parse(kind);
		String now = Instant.now().toString();
		act("RESTART", namespace, k, name, "restartedAt=" + now, () -> {
			if (!k.canRestart) throw new ForbiddenException(k + " can't be restarted; delete its pods instead");
			requireExists(namespace, k, name);
			resource(namespace, k, name).patch(PatchContext.of(PatchType.JSON_MERGE), """
					{"metadata":{"annotations":{"%s":%s}},
					 "spec":{"template":{"metadata":{"annotations":{"kubectl.kubernetes.io/restartedAt":"%s"}}}}}"""
					.formatted(CHANGE_CAUSE, json("restarted by " + currentUser()), now));
			return null;
		});
	}

	/**
	 * A Deployment's revisions, newest first: its ReplicaSets, as {@code kubectl rollout history} lists them. Read-only,
	 * for every signed-in user. Other kinds keep their history elsewhere (ControllerRevisions): not supported here.
	 */
	public List<Revision> history(String namespace, String kind, String name) {
		Kind k = Kind.parse(kind);
		if (k != Kind.Deployment) throw new NotFoundException("History is only kept for Deployments, not " + k);
		Deployment d = deployment(namespace, name);
		long current = revisionOf(d.getMetadata());
		List<Revision> out = new ArrayList<>();
		for (ReplicaSet rs : replicaSets(d)) {
			long rev = revisionOf(rs.getMetadata());
			var st = rs.getStatus();
			out.add(new Revision(rev, rs.getMetadata().getName(), images(rs.getSpec().getTemplate()),
					annotation(rs.getMetadata(), CHANGE_CAUSE), rs.getMetadata().getCreationTimestamp(),
					n(st == null ? null : st.getReplicas()), n(st == null ? null : st.getReadyReplicas()), rev == current));
		}
		out.sort(Comparator.comparingLong(Revision::revision).reversed());
		return out;
	}

	/**
	 * Same as {@code kubectl rollout undo [--to-revision]}: the old ReplicaSet's pod template goes back onto the
	 * Deployment (without its {@code pod-template-hash}), so the controller scales that ReplicaSet up again and it
	 * becomes the newest revision. {@code revision} null: the one before the current.
	 */
	public void rollback(String namespace, String kind, String name, Long revision) {
		Kind k = Kind.parse(kind);
		act("ROLLBACK", namespace, k, name, null, () -> {
			if (k != Kind.Deployment) throw new ForbiddenException("Only Deployments can be rolled back here, not " + k);
			Deployment d = deployment(namespace, name);
			long current = revisionOf(d.getMetadata());
			List<ReplicaSet> sets = replicaSets(d);
			ReplicaSet target = revision != null
					? sets.stream().filter(rs -> revisionOf(rs.getMetadata()) == revision).findFirst()
							.orElseThrow(() -> new NotFoundException("Revision " + revision + " of " + namespace + "/" + name + " not found"))
					: sets.stream().filter(rs -> revisionOf(rs.getMetadata()) < current)
							.max(Comparator.comparingLong(rs -> revisionOf(rs.getMetadata())))
							.orElseThrow(() -> new IllegalArgumentException(namespace + "/" + name + " has no earlier revision to roll back to"));
			long to = revisionOf(target.getMetadata());
			if (to == current) throw new IllegalArgumentException("Revision " + to + " is already running");
			PodTemplateSpec template = new PodTemplateSpecBuilder(target.getSpec().getTemplate()).build();
			if (template.getMetadata() != null && template.getMetadata().getLabels() != null) {
				Map<String, String> labels = new TreeMap<>(template.getMetadata().getLabels());
				labels.remove("pod-template-hash");
				template.getMetadata().setLabels(labels);
			}
			String cause = "rolled back to revision " + to + " (" + String.join(", ", images(template)) + ") by " + currentUser();
			client.apps().deployments().inNamespace(namespace).withName(name).edit(old -> new DeploymentBuilder(old)
					.editMetadata().addToAnnotations(CHANGE_CAUSE, cause).endMetadata()
					.editSpec().withTemplate(template).endSpec().build());
			return "revision " + current + " -> " + to;
		});
	}

	private Deployment deployment(String namespace, String name) {
		Deployment d = client.apps().deployments().inNamespace(namespace).withName(name).get();
		if (d == null) throw new NotFoundException("Deployment " + namespace + "/" + name + " not found");
		return d;
	}

	/** The ReplicaSets the Deployment owns (by uid; ownerReferences is an empty list, not null, when unset). */
	private List<ReplicaSet> replicaSets(Deployment d) {
		String uid = d.getMetadata().getUid();
		return client.apps().replicaSets().inNamespace(d.getMetadata().getNamespace()).list().getItems().stream()
				.filter(rs -> {
					List<OwnerReference> owners = rs.getMetadata().getOwnerReferences();
					return owners != null && owners.stream().anyMatch(o -> "Deployment".equals(o.getKind())
							&& (Objects.equals(o.getUid(), uid) || uid == null && d.getMetadata().getName().equals(o.getName())));
				})
				.toList();
	}

	private static long revisionOf(ObjectMeta meta) {
		String v = annotation(meta, REVISION);
		try {
			return v == null ? 0 : Long.parseLong(v.trim());
		} catch (NumberFormatException e) {
			return 0;
		}
	}

	private static String annotation(ObjectMeta meta, String key) {
		return meta == null || meta.getAnnotations() == null ? null : meta.getAnnotations().get(key);
	}

	private static List<String> images(PodTemplateSpec t) {
		if (t == null || t.getSpec() == null || t.getSpec().getContainers() == null) return List.of();
		return t.getSpec().getContainers().stream().map(Container::getImage).filter(Objects::nonNull).toList();
	}

	/** A JSON string literal (quotes and backslashes escaped), for hand-written patches. */
	private static String json(String v) {
		return "\"" + v.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
	}

	public void scale(String namespace, String kind, String name, int replicas) {
		Kind k = Kind.parse(kind);
		act("SCALE", namespace, k, name, "replicas=" + replicas, () -> {
			if (!k.canScale) throw new ForbiddenException(k + " has no replica count to scale");
			if (replicas < 0 || replicas > MAX_REPLICAS) {
				throw new IllegalArgumentException("Replicas must be between 0 and " + MAX_REPLICAS);
			}
			requireExists(namespace, k, name);
			resource(namespace, k, name).patch(PatchContext.of(PatchType.JSON_MERGE),
					"{\"spec\":{\"replicas\":" + replicas + "}}");
			return null;
		});
	}

	/**
	 * Restart one pod: delete it so its controller (ReplicaSet, StatefulSet, DaemonSet, Job) creates a fresh one,
	 * while the workload's other pods keep running. Refused for a pod without a controller, which would not come
	 * back, and for a static pod (its controller is the Node: deleting the API copy restarts nothing).
	 */
	public void restartPod(String namespace, String name) {
		act("RESTART_POD", namespace, null, name, null, () -> {
			Pod pod = client.pods().inNamespace(namespace).withName(name).get();
			if (pod == null) throw new NotFoundException("Pod " + namespace + "/" + name + " not found");
			var owner = pod.getMetadata().getOwnerReferences() == null ? null
					: pod.getMetadata().getOwnerReferences().stream()
							.filter(o -> Boolean.TRUE.equals(o.getController())).findFirst().orElse(null);
			if (owner == null) {
				throw new ForbiddenException("Pod " + name + " has no controller, so it would not come back. "
						+ "Use Delete pod if that is what you want.");
			}
			if ("Node".equals(owner.getKind())) {
				throw new ForbiddenException("Pod " + name + " is a static pod: the kubelet runs it from a manifest "
						+ "file, so deleting it restarts nothing.");
			}
			client.pods().inNamespace(namespace).withName(name).delete();
			return null;
		});
	}

	/**
	 * Every namespace with Deployments or StatefulSets: how many run and how many Pause scaled to 0. Read-only, for
	 * every signed-in user (the UI shows "paused"; ADMINs also get the buttons).
	 */
	public List<PauseState> pauseStates() {
		Map<String, int[]> counts = new TreeMap<>(); // namespace -> {running, paused}
		for (HasMetadata w : scalable(null)) {
			int[] c = counts.computeIfAbsent(w.getMetadata().getNamespace(), k -> new int[2]);
			int r = replicas(w);
			if (r > 0) c[0]++;
			else if (pausedReplicas(w) != null) c[1]++;
		}
		List<PauseState> out = new ArrayList<>();
		counts.forEach((ns, c) -> out.add(new PauseState(ns, c[0], c[1], protectedReason(ns))));
		return out;
	}

	/**
	 * Pause a namespace: scale every running Deployment and StatefulSet to 0, remembering its replica count in the
	 * annotation {@value #PAUSED_REPLICAS}. Volumes, Secrets and Services stay; DaemonSets keep running. Refused for
	 * Kubernetes' own namespaces and for the one Red Skull runs in.
	 */
	public PauseResult pause(String namespace) {
		List<String> changed = new ArrayList<>();
		actOn("PAUSE", namespace, "Namespace", namespace, null, () -> {
			String reason = protectedReason(namespace);
			if (reason != null) throw new ForbiddenException(reason);
			requireNamespace(namespace);
			for (HasMetadata w : scalable(namespace)) {
				int r = replicas(w);
				if (r == 0) continue;
				patch(w, "{\"metadata\":{\"annotations\":{\"%s\":\"%d\"}},\"spec\":{\"replicas\":0}}"
						.formatted(PAUSED_REPLICAS, r));
				changed.add(kindOf(w) + "/" + w.getMetadata().getName() + " " + r + "→0");
			}
			return changed.isEmpty() ? "nothing running" : String.join(", ", changed);
		});
		return new PauseResult(namespace, changed);
	}

	/** Resume a paused namespace: every workload Pause scaled to 0 gets its replica count back. */
	public PauseResult resume(String namespace) {
		List<String> changed = new ArrayList<>();
		actOn("RESUME", namespace, "Namespace", namespace, null, () -> {
			requireNamespace(namespace);
			for (HasMetadata w : scalable(namespace)) {
				Integer back = pausedReplicas(w);
				if (back == null) continue;
				// Someone scaled it up meanwhile (or redeployed): keep that count, only drop the note.
				int now = replicas(w);
				int target = now > 0 ? now : back;
				patch(w, "{\"metadata\":{\"annotations\":{\"%s\":null}},\"spec\":{\"replicas\":%d}}"
						.formatted(PAUSED_REPLICAS, target));
				changed.add(kindOf(w) + "/" + w.getMetadata().getName() + " " + now + "→" + target);
			}
			return changed.isEmpty() ? "nothing paused" : String.join(", ", changed);
		});
		return new PauseResult(namespace, changed);
	}

	/** Why this namespace can't be paused, or null. */
	String protectedReason(String namespace) {
		if (SYSTEM_NAMESPACES.contains(namespace)) return namespace + " is one of Kubernetes' own namespaces.";
		if (namespace.equals(home)) {
			return namespace + " runs Red Skull itself and its database: pausing it would stop this console.";
		}
		return null;
	}

	private void requireNamespace(String namespace) {
		if (client.namespaces().withName(namespace).get() == null) {
			throw new NotFoundException("Namespace " + namespace + " not found");
		}
	}

	/** Deployments and StatefulSets of one namespace, or of all (null). */
	private List<HasMetadata> scalable(String namespace) {
		var apps = client.apps();
		List<HasMetadata> out = new ArrayList<>();
		out.addAll(namespace == null ? apps.deployments().inAnyNamespace().list().getItems()
				: apps.deployments().inNamespace(namespace).list().getItems());
		out.addAll(namespace == null ? apps.statefulSets().inAnyNamespace().list().getItems()
				: apps.statefulSets().inNamespace(namespace).list().getItems());
		return out;
	}

	/** Items of a list may carry no kind, so it comes from the class. */
	private static Kind kindOf(HasMetadata w) {
		return w instanceof Deployment ? Kind.Deployment : Kind.StatefulSet;
	}

	private void patch(HasMetadata w, String json) {
		Kind k = kindOf(w);
		resource(w.getMetadata().getNamespace(), k, w.getMetadata().getName()).patch(PatchContext.of(PatchType.JSON_MERGE), json);
	}

	private static int replicas(HasMetadata w) {
		Integer r = switch (w) {
			case Deployment d -> d.getSpec() == null ? null : d.getSpec().getReplicas();
			case StatefulSet s -> s.getSpec() == null ? null : s.getSpec().getReplicas();
			default -> null;
		};
		return r == null ? 1 : r; // Kubernetes' default
	}

	/** The count Pause noted, or null when not paused (or the note is unreadable). */
	private static Integer pausedReplicas(HasMetadata w) {
		var a = w.getMetadata().getAnnotations();
		String v = a == null ? null : a.get(PAUSED_REPLICAS);
		if (v == null) return null;
		try {
			int n = Integer.parseInt(v.trim());
			return n > 0 && n <= MAX_REPLICAS ? n : null;
		} catch (NumberFormatException e) {
			return null;
		}
	}

	/** Its controller (if any) creates a replacement; a pod without one is gone for good. */
	public void deletePod(String namespace, String name) {
		act("DELETE_POD", namespace, null, name, null, () -> {
			Pod pod = client.pods().inNamespace(namespace).withName(name).get();
			if (pod == null) throw new NotFoundException("Pod " + namespace + "/" + name + " not found");
			client.pods().inNamespace(namespace).withName(name).delete();
			return null;
		});
	}

	private void act(String action, String namespace, Kind kind, String name, String detail, Supplier<String> body) {
		actOn(action, namespace, kind == null ? "Pod" : kind.name(), name, detail, body);
	}

	/**
	 * Checks the role and the server switch, runs the action, and audits it either way. The body may return a detail
	 * for the audit (what it changed), used when {@code detail} is null.
	 */
	private void actOn(String action, String namespace, String kindName, String name, String detail, Supplier<String> body) {
		String user = currentUser();
		try {
			if (!props.allowActions()) {
				throw new ForbiddenException("Actions are disabled on the server (redskull.allow-actions=false).");
			}
			if (!Roles.currentUserIsAdmin()) throw new ForbiddenException("This action needs the ADMIN role.");
			String done = body.get();
			audit.record(user, action, namespace, kindName, name, detail != null ? detail : done, null);
		} catch (RuntimeException e) {
			audit.record(user, action, namespace, kindName, name, detail,
					Objects.requireNonNullElse(e.getMessage(), e.getClass().getSimpleName()));
			throw e;
		}
	}

	private void requireExists(String namespace, Kind k, String name) {
		if (resource(namespace, k, name).get() == null) {
			throw new NotFoundException(k + " " + namespace + "/" + name + " not found");
		}
	}

	private Resource<? extends HasMetadata> resource(String namespace, Kind k, String name) {
		var apps = client.apps();
		return switch (k) {
			case Deployment -> apps.deployments().inNamespace(namespace).withName(name);
			case StatefulSet -> apps.statefulSets().inNamespace(namespace).withName(name);
			case DaemonSet -> apps.daemonSets().inNamespace(namespace).withName(name);
			case ReplicaSet -> apps.replicaSets().inNamespace(namespace).withName(name);
		};
	}

	private static String currentUser() {
		var auth = SecurityContextHolder.getContext().getAuthentication();
		return auth == null ? "anonymous" : auth.getName();
	}

	private static int n(Integer v) {
		return v == null ? 0 : v;
	}
}
