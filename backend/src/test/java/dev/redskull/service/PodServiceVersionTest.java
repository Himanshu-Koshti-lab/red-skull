package dev.redskull.service;

import io.fabric8.kubernetes.api.model.Pod;
import io.fabric8.kubernetes.api.model.PodBuilder;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

class PodServiceVersionTest {

	@Test
	void imageTags() {
		assertEquals("0.14.1", PodService.imageTag("pgaas:0.14.1"));
		assertEquals("1.2", PodService.imageTag("registry.local:5000/team/app:1.2"));
		assertEquals("latest", PodService.imageTag("registry.local:5000/team/app"));
		assertEquals("latest", PodService.imageTag("nginx"));
		assertEquals("v1.37.0", PodService.imageTag("registry.k8s.io/kube-proxy:v1.37.0@sha256:abcdef0123456789abcdef"));
		assertEquals("@abcdef012345", PodService.imageTag("ghcr.io/x/app@sha256:abcdef0123456789abcdef"));
		assertNull(PodService.imageTag(""));
	}

	private static Pod pod(Map<String, String> labels, String... containers) {
		var b = new PodBuilder().withNewMetadata().withName("p").withLabels(labels).endMetadata().withNewSpec();
		for (int i = 0; i < containers.length; i += 2) {
			b = b.addNewContainer().withName(containers[i]).withImage(containers[i + 1]).endContainer();
		}
		return b.endSpec().build();
	}

	@Test
	void versionLabelWinsOverTheImageTag() {
		assertEquals("2.0.0", PodService.versionOf(pod(Map.of("app.kubernetes.io/version", "2.0.0"), "web", "web:dev"), "web"));
		assertEquals("3", PodService.versionOf(pod(Map.of("version", "3"), "web", "web:dev"), "web"));
	}

	@Test
	void theAppsOwnContainerIsTheMainOne() {
		assertEquals("0.14.1", PodService.versionOf(pod(Map.of(), "sidecar", "envoy:1.30", "pgaas", "pgaas:0.14.1"), "pgaas"));
		assertEquals("1.30", PodService.versionOf(pod(Map.of(), "sidecar", "envoy:1.30", "main", "x:9"), "pgaas"));
	}
}
