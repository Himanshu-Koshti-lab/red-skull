package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import io.fabric8.kubernetes.api.model.PodBuilder;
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
		return new WorkloadService(client, new RedSkullProperties(true, true, 5000, allowActions), audit);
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
}
