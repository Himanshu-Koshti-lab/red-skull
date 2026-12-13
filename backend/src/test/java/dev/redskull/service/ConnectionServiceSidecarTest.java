package dev.redskull.service;

import dev.redskull.dto.Dtos.Connection;
import io.fabric8.kubernetes.api.model.PodBuilder;
import io.fabric8.kubernetes.api.model.ServiceBuilder;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.server.mock.EnableKubernetesMockClient;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** A reference held only by a native sidecar is reported as coming from that sidecar. */
@EnableKubernetesMockClient(crud = true)
class ConnectionServiceSidecarTest {

	KubernetesClient client;

	private void service(String ns, String name, String app) {
		client.services().inNamespace(ns).resource(new ServiceBuilder().withNewMetadata().withName(name).withNamespace(ns)
				.endMetadata().withNewSpec().withSelector(Map.of("app.kubernetes.io/name", app)).endSpec().build()).create();
	}

	private void pod(String ns, String name, String app) {
		client.pods().inNamespace(ns).resource(new PodBuilder().withNewMetadata().withName(name).withNamespace(ns)
				.withLabels(Map.of("app.kubernetes.io/name", app)).endMetadata()
				.withNewSpec().addNewContainer().withName(app).withImage(app + ":1").endContainer().endSpec().build()).create();
	}

	@Test
	void sidecarReferencesAreMarked() {
		pod("infra-dev", "pgaas-1", "pgaas");
		service("infra-dev", "pgaas", "pgaas");
		pod("product-dev", "ers-1", "ers");
		service("product-dev", "ers", "ers");
		// falcon: the app reaches ERS itself, its pgaas-agent sidecar reaches PGaas.
		client.pods().inNamespace("product-dev").resource(new PodBuilder().withNewMetadata().withName("falcon-1")
				.withNamespace("product-dev").withLabels(Map.of("app.kubernetes.io/name", "falcon")).endMetadata()
				.withNewSpec()
				.addNewInitContainer().withName("pgaas-agent").withImage("pgaas-agent:0.11.0").withRestartPolicy("Always")
				.addNewEnv().withName("PGAAS_URL").withValue("http://pgaas.infra-dev.svc.cluster.local:8090").endEnv()
				.endInitContainer()
				.addNewContainer().withName("falcon").withImage("falcon:0.1.0")
				.addNewEnv().withName("ERS_URL").withValue("http://ers.product-dev.svc.cluster.local:8098").endEnv()
				.endContainer().endSpec().build()).create();

		List<Connection> all = new ConnectionService(client).connections();
		Connection toPgaas = all.stream().filter(c -> c.fromApp().equals("falcon") && c.toApp().equals("pgaas")).findFirst().orElseThrow();
		Connection toErs = all.stream().filter(c -> c.fromApp().equals("falcon") && c.toApp().equals("ers")).findFirst().orElseThrow();

		assertEquals(List.of("pgaas-agent"), toPgaas.sidecars());
		assertFalse(toPgaas.direct());
		assertEquals(List.of("env PGAAS_URL (sidecar pgaas-agent)"), toPgaas.via());

		assertEquals(List.of(), toErs.sidecars());
		assertTrue(toErs.direct());
	}
}
