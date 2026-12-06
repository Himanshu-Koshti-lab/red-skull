package dev.redskull.service;

import dev.redskull.service.ConnectionService.ServiceRef;
import io.fabric8.kubernetes.api.model.Pod;
import io.fabric8.kubernetes.api.model.PodBuilder;
import io.fabric8.kubernetes.api.model.ServiceBuilder;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ConnectionServiceTest {

	private static Set<ServiceRef> refs(String key, String value) {
		return ConnectionService.references(key, value, "app-ns");
	}

	@Test
	void qualifiedNamesPointAtTheirNamespace() {
		assertEquals(Set.of(new ServiceRef("postgres", "pgaas")),
				refs("SPRING_DATASOURCE_URL", "jdbc:postgresql://postgres.pgaas.svc.cluster.local:5432/app"));
		assertEquals(Set.of(new ServiceRef("postgres", "pgaas")), refs("X", "postgres.pgaas.svc"));
		assertEquals(Set.of(new ServiceRef("pgaas", "pgaas")), refs("PGAAS_URL", "http://pgaas.pgaas:8090/api"));
	}

	@Test
	void bareNamesNeedToReadLikeAHost() {
		assertEquals(Set.of(new ServiceRef("rpaas-pgaas-agent", "app-ns")),
				refs("AGENT", "http://rpaas-pgaas-agent:8080"));
		assertEquals(Set.of(new ServiceRef("cache", "app-ns")), refs("X", "cache:6379"));
		assertEquals(Set.of(new ServiceRef("db", "app-ns")), refs("X", "user@db/name"));
		assertEquals(Set.of(new ServiceRef("servicenow", "app-ns")), refs("SERVICENOW_HOST", "servicenow"));
	}

	@Test
	void plainWordsAreNotServices() {
		assertTrue(refs("DB_USER", "postgres").isEmpty(), "a user name is not a host");
		assertTrue(refs("LOG_LEVEL", "info debug").isEmpty());
		assertTrue(refs("SERVER_PORT", "8080").isEmpty());
		assertTrue(refs("X", "").isEmpty());
		assertTrue(refs("X", null).isEmpty());
	}

	@Test
	void servicesResolveToTheAppOfTheirPods() {
		Pod pg = new PodBuilder().withNewMetadata().withName("postgres-0").withNamespace("pgaas")
				.withLabels(Map.of("app", "postgres", "statefulset.kubernetes.io/pod-name", "postgres-0"))
				.endMetadata().build();
		Pod other = new PodBuilder().withNewMetadata().withName("web-1").withNamespace("pgaas")
				.withLabels(Map.of("app", "web")).endMetadata().build();
		var svc = new ServiceBuilder().withNewMetadata().withName("postgres").withNamespace("pgaas").endMetadata()
				.withNewSpec().withSelector(Map.of("app", "postgres")).endSpec().build();
		var headless = new ServiceBuilder().withNewMetadata().withName("kubernetes").withNamespace("default")
				.endMetadata().withNewSpec().endSpec().build();

		var targets = ConnectionService.serviceTargets(List.of(other, pg), List.of(svc, headless));

		assertEquals(1, targets.size(), "a Service without a selector has no app");
		assertEquals(new ConnectionService.Target("pgaas", "postgres"), targets.get(new ServiceRef("postgres", "pgaas")));
	}
}
