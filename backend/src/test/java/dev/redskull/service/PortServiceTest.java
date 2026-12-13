package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import dev.redskull.dto.Dtos.PortEntry;
import io.fabric8.kubernetes.api.model.PodBuilder;
import io.fabric8.kubernetes.api.model.ServiceBuilder;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.server.mock.EnableKubernetesMockClient;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** Services with their app and ports; the local port from the annotation, the config, else a suggestion. */
@EnableKubernetesMockClient(crud = true)
class PortServiceTest {

	KubernetesClient client;

	private void service(String ns, String name, Map<String, String> annotations, int... ports) {
		var b = new ServiceBuilder().withNewMetadata().withName(name).withNamespace(ns).withAnnotations(annotations)
				.endMetadata().withNewSpec().withSelector(Map.of("app.kubernetes.io/name", name));
		for (int p : ports) b = b.addNewPort().withName("p" + p).withPort(p).endPort();
		client.services().inNamespace(ns).resource(b.endSpec().build()).create();
	}

	private void pod(String ns, String app, boolean ready) {
		client.pods().inNamespace(ns).resource(new PodBuilder().withNewMetadata().withName(app + "-x").withNamespace(ns)
				.withLabels(Map.of("app.kubernetes.io/name", app)).endMetadata().withNewStatus().addNewCondition()
				.withType("Ready").withStatus(ready ? "True" : "False").endCondition().endStatus().build()).create();
	}

	private PortService service(List<String> localPorts) {
		return new PortService(client, new RedSkullProperties(true, true, 5000, true, null, localPorts));
	}

	@Test
	void localPortFromAnnotationConfigOrSuggestion() {
		service("infra-dev", "hawkeye", Map.of(PortService.LOCAL_PORT_ANNOTATION, "8195"), 8095);
		service("infra-dev", "pgaas", Map.of(), 8090, 5432);
		service("infra-dev", "red-skull", Map.of(), 80);
		pod("infra-dev", "pgaas", true);
		service("product-dev", "eds", Map.of(), 8097);

		List<PortEntry> all = service(List.of("infra-dev/pgaas=8102", "infra-dev/hawkeye=9999", "bad", "x/y=notaport"))
				.ports(List.of("infra-dev"));
		assertEquals(List.of("hawkeye", "pgaas", "red-skull"), all.stream().map(PortEntry::service).toList());

		var hawkeye = all.get(0).ports().get(0);
		assertEquals(8195, hawkeye.localPort()); // the annotation wins over the config
		assertEquals("annotation", hawkeye.localPortSource());

		var pgaas = all.get(1);
		assertEquals(1, pgaas.ready());
		assertEquals(1, pgaas.pods());
		assertEquals(8102, pgaas.ports().get(0).localPort());
		assertEquals("config", pgaas.ports().get(0).localPortSource());
		assertEquals(5432, pgaas.ports().get(1).localPort()); // only the first port is configured
		assertEquals("suggested", pgaas.ports().get(1).localPortSource());

		assertEquals(8080, all.get(2).ports().get(0).localPort()); // port 80 needs root locally: 8000 + 80
	}
}
