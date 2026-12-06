package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import dev.redskull.dto.Dtos.ScaledDown;
import dev.redskull.dto.Dtos.WorkloadInfo;
import dev.redskull.security.Roles;
import io.fabric8.kubernetes.api.model.HasMetadata;
import io.fabric8.kubernetes.api.model.ObjectMeta;
import io.fabric8.kubernetes.api.model.Pod;
import io.fabric8.kubernetes.api.model.PodBuilder;
import io.fabric8.kubernetes.api.model.PodSpec;
import io.fabric8.kubernetes.api.model.PodTemplateSpec;
import io.fabric8.kubernetes.api.model.apps.DaemonSet;
import io.fabric8.kubernetes.api.model.apps.Deployment;
import io.fabric8.kubernetes.api.model.apps.ReplicaSet;
import io.fabric8.kubernetes.api.model.apps.StatefulSet;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.dsl.Resource;
import io.fabric8.kubernetes.client.dsl.base.PatchContext;
import io.fabric8.kubernetes.client.dsl.base.PatchType;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.function.Supplier;

/**
 * The write actions: rollout restart of a workload, delete a pod, scale a workload. ADMIN-only, and only while
 * {@code redskull.allow-actions} is on. Each one is recorded by {@link ActionAuditService}, failures included.
 */
@Service
public class WorkloadService {

	/** Upper bound for a scale request, so a typo can't ask for thousands of pods. */
	public static final int MAX_REPLICAS = 50;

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

	public WorkloadService(KubernetesClient client, RedSkullProperties props, ActionAuditService audit) {
		this.client = client;
		this.props = props;
		this.audit = audit;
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
					{"spec":{"template":{"metadata":{"annotations":{"kubectl.kubernetes.io/restartedAt":"%s"}}}}}"""
					.formatted(now));
			return null;
		});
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

	/** Its controller (if any) creates a replacement; a pod without one is gone for good. */
	public void deletePod(String namespace, String name) {
		act("DELETE_POD", namespace, null, name, null, () -> {
			Pod pod = client.pods().inNamespace(namespace).withName(name).get();
			if (pod == null) throw new NotFoundException("Pod " + namespace + "/" + name + " not found");
			client.pods().inNamespace(namespace).withName(name).delete();
			return null;
		});
	}

	/** Checks the role and the server switch, runs the action, and audits it either way. */
	private void act(String action, String namespace, Kind kind, String name, String detail, Supplier<Void> body) {
		String user = currentUser();
		String kindName = kind == null ? "Pod" : kind.name();
		try {
			if (!props.allowActions()) {
				throw new ForbiddenException("Actions are disabled on the server (redskull.allow-actions=false).");
			}
			if (!Roles.currentUserIsAdmin()) throw new ForbiddenException("This action needs the ADMIN role.");
			body.get();
			audit.record(user, action, namespace, kindName, name, detail, null);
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
