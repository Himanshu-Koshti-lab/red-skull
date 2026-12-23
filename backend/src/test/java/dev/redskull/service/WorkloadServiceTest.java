package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import io.fabric8.kubernetes.api.model.PodBuilder;
import io.fabric8.kubernetes.api.model.apps.ReplicaSetBuilder;
import dev.redskull.dto.Dtos.Revision;
import io.fabric8.kubernetes.api.model.apps.DaemonSetBuilder;
import io.fabric8.kubernetes.api.model.apps.Deployment;
import io.fabric8.kubernetes.api.model.apps.DeploymentBuilder;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.server.mock.EnableKubernetesMockClient;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

@EnableKubernetesMockClient(crud = true)
class WorkloadServiceTest {

	KubernetesClient client;

	/** What the audit saw: "user ACTION Kind ns/name detail -> OK|error". */
	private final List<String> audited = new ArrayList<>();

	private WorkloadService service(boolean allowActions) {
		var audit = new ActionAuditService(null) {
			@Override
			public void record(String u, String a, String ns, String k, String n, String d, String error) {
				audited.add(u + " " + a + " " + k + " " + ns + "/" + n + " " + d + " -> " + (error == null ? "OK" : error));
			}
		};
		return new WorkloadService(client, new RedSkullProperties(true, true, 5000, allowActions, null, null), audit, "infra-dev");
	}

	private static void signIn(String user, String role) {
		SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(user, null,
				List.of(new SimpleGrantedAuthority("ROLE_" + role))));
	}

	@BeforeEach
	void seed() {
		client.apps().deployments().inNamespace("shop").resource(new DeploymentBuilder()
				.withNewMetadata().withName("web").withNamespace("shop").endMetadata()
				.withNewSpec().withReplicas(2)
				.withNewSelector().withMatchLabels(Map.of("app", "web")).endSelector()
				.withNewTemplate().withNewMetadata().withLabels(Map.of("app", "web")).endMetadata()
				.withNewSpec().addNewContainer().withName("web").withImage("web:1.0").endContainer().endSpec()
				.endTemplate().endSpec().build()).create();
		client.apps().daemonSets().inNamespace("shop").resource(new DaemonSetBuilder()
				.withNewMetadata().withName("agent").withNamespace("shop").endMetadata()
				.withNewSpec().withNewTemplate().withNewSpec().addNewContainer().withName("a").withImage("a:1")
				.endContainer().endSpec().endTemplate().endSpec().build()).create();
		client.pods().inNamespace("shop").resource(new PodBuilder()
				.withNewMetadata().withName("web-abc").withNamespace("shop").endMetadata().build()).create();
		signIn("alice", "ADMIN");
	}

	@AfterEach
	void signOut() {
		SecurityContextHolder.clearContext();
	}

	private Deployment web() {
		return client.apps().deployments().inNamespace("shop").withName("web").get();
	}

	@Test
	void scaleSetsReplicasAndIsAudited() {
		service(true).scale("shop", "deployment", "web", 5);
		assertEquals(5, web().getSpec().getReplicas());
		assertEquals(List.of("alice SCALE Deployment shop/web replicas=5 -> OK"), audited);
	}

	@Test
	void restartStampsThePodTemplate() {
		service(true).restart("shop", "Deployment", "web");
		var annotations = web().getSpec().getTemplate().getMetadata().getAnnotations();
		assertNotNull(annotations.get("kubectl.kubernetes.io/restartedAt"));
		assertTrue(audited.getFirst().startsWith("alice RESTART Deployment shop/web restartedAt="));
		assertTrue(audited.getFirst().endsWith("-> OK"));
	}

	@Test
	void deletePodRemovesIt() {
		service(true).deletePod("shop", "web-abc");
		assertNull(client.pods().inNamespace("shop").withName("web-abc").get());
		assertEquals(List.of("alice DELETE_POD Pod shop/web-abc null -> OK"), audited);
	}

	@Test
	void restartPodReplacesOnlyAControlledPod() {
		client.pods().inNamespace("shop").resource(new PodBuilder()
				.withNewMetadata().withName("web-xyz").withNamespace("shop")
				.addNewOwnerReference().withKind("ReplicaSet").withName("web-1").withApiVersion("apps/v1")
				.withUid("u1").withController(true).endOwnerReference()
				.endMetadata().build()).create();
		var s = service(true);
		s.restartPod("shop", "web-xyz");
		assertNull(client.pods().inNamespace("shop").withName("web-xyz").get());
		assertNotNull(client.pods().inNamespace("shop").withName("web-abc").get(), "other pods untouched");
		assertEquals(2, web().getSpec().getReplicas());
		assertEquals("alice RESTART_POD Pod shop/web-xyz null -> OK", audited.getLast());

		// web-abc has no controller: restarting it would delete it for good.
		var e = assertThrows(ForbiddenException.class, () -> s.restartPod("shop", "web-abc"));
		assertTrue(e.getMessage().contains("no controller"));
		assertNotNull(client.pods().inNamespace("shop").withName("web-abc").get());
	}

	@Test
	void pauseScalesTheNamespaceToZeroAndResumeBringsTheCountsBack() {
		client.namespaces().resource(new io.fabric8.kubernetes.api.model.NamespaceBuilder()
				.withNewMetadata().withName("shop").endMetadata().build()).create();
		client.apps().statefulSets().inNamespace("shop").resource(new io.fabric8.kubernetes.api.model.apps.StatefulSetBuilder()
				.withNewMetadata().withName("db").withNamespace("shop").endMetadata()
				.withNewSpec().withReplicas(1).withServiceName("db")
				.withNewSelector().withMatchLabels(Map.of("app", "db")).endSelector()
				.withNewTemplate().withNewMetadata().withLabels(Map.of("app", "db")).endMetadata()
				.withNewSpec().addNewContainer().withName("db").withImage("postgres:17").endContainer().endSpec()
				.endTemplate().endSpec().build()).create();
		var s = service(true);

		var paused = s.pause("shop");
		assertEquals(List.of("Deployment/web 2→0", "StatefulSet/db 1→0"), paused.changed());
		assertEquals(0, web().getSpec().getReplicas());
		assertEquals("2", web().getMetadata().getAnnotations().get(WorkloadService.PAUSED_REPLICAS));
		assertEquals(0, client.apps().statefulSets().inNamespace("shop").withName("db").get().getSpec().getReplicas());
		assertEquals(List.of(new dev.redskull.dto.Dtos.PauseState("shop", 0, 2, null)), s.pauseStates());
		assertEquals("alice PAUSE Namespace shop/shop Deployment/web 2→0, StatefulSet/db 1→0 -> OK", audited.getLast());

		// Pausing again changes nothing and keeps the remembered counts.
		assertEquals(List.of(), s.pause("shop").changed());
		assertEquals("2", web().getMetadata().getAnnotations().get(WorkloadService.PAUSED_REPLICAS));

		var resumed = s.resume("shop");
		assertEquals(List.of("Deployment/web 0→2", "StatefulSet/db 0→1"), resumed.changed());
		assertEquals(2, web().getSpec().getReplicas());
		assertNull(web().getMetadata().getAnnotations() == null ? null
				: web().getMetadata().getAnnotations().get(WorkloadService.PAUSED_REPLICAS));
		assertEquals(List.of(new dev.redskull.dto.Dtos.PauseState("shop", 2, 0, null)), s.pauseStates());
	}

	@Test
	void resumeKeepsACountSetWhilePaused() {
		client.namespaces().resource(new io.fabric8.kubernetes.api.model.NamespaceBuilder()
				.withNewMetadata().withName("shop").endMetadata().build()).create();
		var s = service(true);
		s.pause("shop");
		s.scale("shop", "Deployment", "web", 3); // e.g. a redeploy while paused
		assertEquals(List.of("Deployment/web 3→3"), s.resume("shop").changed());
		assertEquals(3, web().getSpec().getReplicas());
	}

	@Test
	void redSkullsOwnAndKubernetesNamespacesCannotBePaused() {
		var s = service(true);
		var home = assertThrows(ForbiddenException.class, () -> s.pause("infra-dev"));
		assertTrue(home.getMessage().contains("runs Red Skull itself"));
		assertThrows(ForbiddenException.class, () -> s.pause("kube-system"));
		assertTrue(audited.getLast().startsWith("alice PAUSE Namespace kube-system/kube-system"));
		assertTrue(audited.getLast().contains("Kubernetes' own namespaces"));

		signIn("bob", "VIEWER");
		client.namespaces().resource(new io.fabric8.kubernetes.api.model.NamespaceBuilder()
				.withNewMetadata().withName("shop").endMetadata().build()).create();
		assertThrows(ForbiddenException.class, () -> s.pause("shop"));
		assertEquals(2, web().getSpec().getReplicas());
	}

	@Test
	void viewersCannotActAndTheAttemptIsAudited() {
		signIn("bob", "VIEWER");
		assertThrows(ForbiddenException.class, () -> service(true).scale("shop", "Deployment", "web", 0));
		assertEquals(2, web().getSpec().getReplicas());
		assertEquals(List.of("bob SCALE Deployment shop/web replicas=0 -> This action needs the ADMIN role."), audited);
	}

	@Test
	void theServerSwitchTurnsActionsOff() {
		assertThrows(ForbiddenException.class, () -> service(false).deletePod("shop", "web-abc"));
		assertNotNull(client.pods().inNamespace("shop").withName("web-abc").get());
	}

	@Test
	void limitsAndUnsupportedActions() {
		var s = service(true);
		assertThrows(IllegalArgumentException.class, () -> s.scale("shop", "Deployment", "web", WorkloadService.MAX_REPLICAS + 1));
		assertThrows(IllegalArgumentException.class, () -> s.scale("shop", "Deployment", "web", -1));
		assertThrows(ForbiddenException.class, () -> s.scale("shop", "DaemonSet", "agent", 3), "a DaemonSet has no replica count");
		assertThrows(NotFoundException.class, () -> s.restart("shop", "Deployment", "nope"));
		assertThrows(NotFoundException.class, () -> s.restart("shop", "CronJob", "x"));
		assertEquals(2, web().getSpec().getReplicas());
	}

	@Test
	void scaledToZeroIsListedWithItsAppAndVersion() {
		var s = service(true);
		assertEquals(List.of(), s.scaledDown());
		s.scale("shop", "Deployment", "web", 0);
		assertEquals(List.of(new dev.redskull.dto.Dtos.ScaledDown("shop", "Deployment", "web", "web", "1.0")), s.scaledDown());
		s.scale("shop", "Deployment", "web", 1);
		assertEquals(List.of(), s.scaledDown());
	}

	@Test
	void workloadInfoSaysWhatIsPossible() {
		var d = service(true).workload("shop", "Deployment", "web");
		assertEquals(2, d.replicas());
		assertTrue(d.canScale() && d.canRestart());
		var ds = service(true).workload("shop", "DaemonSet", "agent");
		assertFalse(ds.canScale());
		assertTrue(ds.canRestart());
	}

	/** The mock server runs no controllers: make the ReplicaSets and the revision annotations by hand. */
	private void revisions() {
		Deployment d = web();
		d.getMetadata().setAnnotations(Map.of(WorkloadService.REVISION, "2"));
		client.apps().deployments().inNamespace("shop").resource(d).update();
		String uid = web().getMetadata().getUid();
		for (var r : List.of(new String[] {"1", "web:1.0", "aaa"}, new String[] {"2", "web:2.0", "bbb"})) {
			client.apps().replicaSets().inNamespace("shop").resource(new ReplicaSetBuilder()
					.withNewMetadata().withName("web-" + r[2]).withNamespace("shop")
					.withAnnotations(Map.of(WorkloadService.REVISION, r[0], WorkloadService.CHANGE_CAUSE, "deployed " + r[1]))
					.addNewOwnerReference().withKind("Deployment").withName("web").withUid(uid).withApiVersion("apps/v1").endOwnerReference()
					.endMetadata()
					.withNewSpec().withReplicas(r[0].equals("2") ? 2 : 0)
					.withNewTemplate().withNewMetadata().withLabels(Map.of("app", "web", "pod-template-hash", r[2])).endMetadata()
					.withNewSpec().addNewContainer().withName("web").withImage(r[1]).endContainer().endSpec()
					.endTemplate().endSpec().build()).create();
		}
		// A ReplicaSet of another owner: never part of the history.
		client.apps().replicaSets().inNamespace("shop").resource(new ReplicaSetBuilder()
				.withNewMetadata().withName("other-x").withNamespace("shop")
				.withAnnotations(Map.of(WorkloadService.REVISION, "9")).endMetadata()
				.withNewSpec().withNewTemplate().withNewSpec().addNewContainer().withName("o").withImage("o:1")
				.endContainer().endSpec().endTemplate().endSpec().build()).create();
	}

	@Test
	void historyListsTheDeploymentsReplicaSetsNewestFirst() {
		revisions();
		List<Revision> h = service(true).history("shop", "deployment", "web");
		assertEquals(List.of(2L, 1L), h.stream().map(Revision::revision).toList());
		assertEquals(List.of("web:2.0"), h.get(0).images());
		assertTrue(h.get(0).current());
		assertFalse(h.get(1).current());
		assertEquals("deployed web:1.0", h.get(1).cause());
	}

	@Test
	void historyIsReadOnlyForViewersAndOnlyForDeployments() {
		revisions();
		signIn("bob", "VIEWER");
		assertEquals(2, service(true).history("shop", "deployment", "web").size());
		assertThrows(NotFoundException.class, () -> service(true).history("shop", "daemonset", "agent"));
	}

	@Test
	void rollbackRestoresThePreviousTemplateWithoutItsHash() {
		revisions();
		service(true).rollback("shop", "deployment", "web", null);
		Deployment d = web();
		assertEquals("web:1.0", d.getSpec().getTemplate().getSpec().getContainers().get(0).getImage());
		assertEquals(Map.of("app", "web"), d.getSpec().getTemplate().getMetadata().getLabels());
		assertEquals("rolled back to revision 1 (web:1.0) by alice", d.getMetadata().getAnnotations().get(WorkloadService.CHANGE_CAUSE));
		assertEquals(List.of("alice ROLLBACK Deployment shop/web revision 2 -> 1 -> OK"), audited);
	}

	@Test
	void rollbackRefusesTheRunningRevisionUnknownOnesAndViewers() {
		revisions();
		assertThrows(IllegalArgumentException.class, () -> service(true).rollback("shop", "deployment", "web", 2L));
		assertThrows(NotFoundException.class, () -> service(true).rollback("shop", "deployment", "web", 7L));
		signIn("bob", "VIEWER");
		assertThrows(ForbiddenException.class, () -> service(true).rollback("shop", "deployment", "web", 1L));
		assertEquals("web:1.0", web().getSpec().getTemplate().getSpec().getContainers().get(0).getImage());
		assertEquals(3, audited.size());
	}

	@Test
	void restartRecordsWhoDidIt() {
		service(true).restart("shop", "deployment", "web");
		assertEquals("restarted by alice", web().getMetadata().getAnnotations().get(WorkloadService.CHANGE_CAUSE));
	}
}
