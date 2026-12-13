package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import dev.redskull.dto.Dtos.PortForward;
import io.fabric8.kubernetes.api.model.ServiceBuilder;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.server.mock.EnableKubernetesMockClient;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** Only Services with a local port (annotation first, then the setting) are listed. */
@EnableKubernetesMockClient(crud = true)
class PortServiceTest {

	KubernetesClient client;

	private void service(String ns, String name, Map<String, String> annotations, int port) {
		client.services().inNamespace(ns).resource(new ServiceBuilder().withNewMetadata().withName(name).withNamespace(ns)
				.withAnnotations(annotations).endMetadata().withNewSpec().addNewPort().withPort(port).endPort().endSpec()
				.build()).create();
	}

	@Test
	void mainAppsOnly() {
		service("infra-dev", "hawkeye", Map.of(PortService.LOCAL_PORT_ANNOTATION, "8195"), 8095);
		service("infra-dev", "pgaas", Map.of(), 8090);
		service("infra-dev", "pgaas-agent", Map.of(), 8080); // no local port: internal, left out
		service("product-dev", "eds", Map.of(), 8097);

		var ports = new PortService(client, new RedSkullProperties(true, true, 5000, true, null,
				List.of("infra-dev/pgaas=8102", "infra-dev/hawkeye=9999", "product-dev/eds=8197", "bad", "x/y=nope")))
				.forwards();

		assertEquals(List.of(new PortForward("infra-dev", "hawkeye", "hawkeye", 8095, 8195), // annotation wins
				new PortForward("infra-dev", "pgaas", "pgaas", 8090, 8102),
				new PortForward("product-dev", "eds", "eds", 8097, 8197)), ports);
	}
}
