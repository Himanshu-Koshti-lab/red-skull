package dev.redskull.service;

import dev.redskull.dto.Dtos.Topology;
import dev.redskull.dto.Dtos.TopologyEdge;
import dev.redskull.dto.Dtos.TopologyNode;
import io.fabric8.kubernetes.api.model.OwnerReferenceBuilder;
import io.fabric8.kubernetes.api.model.PodBuilder;
import io.fabric8.kubernetes.api.model.ServiceBuilder;
import io.fabric8.kubernetes.api.model.apps.DeploymentBuilder;
import io.fabric8.kubernetes.api.model.apps.ReplicaSetBuilder;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.server.mock.EnableKubernetesMockClient;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Deployment → ReplicaSet → Pod, Service → Pod, Pod → ConfigMap / Secret / PVC, and app → Service it reaches. */
@EnableKubernetesMockClient(crud = true)
class TopologyServiceTest {

	KubernetesClient client;

	private void deployment(String ns, String app, String hash) {
		var labels = Map.of("app.kubernetes.io/name", app);
		client.apps().deployments().inNamespace(ns).resource(new DeploymentBuilder().withNewMetadata().withName(app)
				.withNamespace(ns).withUid(app + "-uid").endMetadata().withNewSpec().withReplicas(1).withNewSelector()
				.withMatchLabels(labels).endSelector().withNewTemplate().withNewMetadata().withLabels(labels).endMetadata()
				.withNewSpec().addNewContainer().withName(app).withImage(app + ":1").endContainer().endSpec().endTemplate()
				.endSpec().build()).create();
		client.apps().replicaSets().inNamespace(ns).resource(new ReplicaSetBuilder().withNewMetadata()
				.withName(app + "-" + hash).withNamespace(ns)
				.withOwnerReferences(new OwnerReferenceBuilder().withKind("Deployment").withName(app).withController(true)
						.withApiVersion("apps/v1").withUid(app + "-uid").build())
				.endMetadata().withNewSpec().withReplicas(1).withNewSelector().withMatchLabels(labels).endSelector()
				.endSpec().build()).create();
		client.services().inNamespace(ns).resource(new ServiceBuilder().withNewMetadata().withName(app).withNamespace(ns)
				.endMetadata().withNewSpec().withSelector(labels).addNewPort().withPort(8080).endPort().endSpec().build())
				.create();
	}

	private PodBuilder pod(String ns, String app, String hash) {
		return new PodBuilder().withNewMetadata().withName(app + "-" + hash + "-x").withNamespace(ns)
				.withLabels(Map.of("app.kubernetes.io/name", app, "pod-template-hash", hash))
				.withOwnerReferences(new OwnerReferenceBuilder().withKind("ReplicaSet").withName(app + "-" + hash)
						.withController(true).withApiVersion("apps/v1").withUid(app + "-rs").build())
				.endMetadata();
	}

	@Test
	void resourcesAndLinks() {
		deployment("infra-dev", "pgaas", "aaa");
		client.pods().inNamespace("infra-dev").resource(pod("infra-dev", "pgaas", "aaa").withNewSpec()
				.addNewContainer().withName("pgaas").withImage("pgaas:1").endContainer().endSpec().withNewStatus().withPhase("Running").endStatus().build()).create();
		deployment("product-dev", "falcon", "bbb");
		client.pods().inNamespace("product-dev").resource(pod("product-dev", "falcon", "bbb").withNewSpec()
				.addNewContainer().withName("falcon").withImage("falcon:1")
				.addNewEnv().withName("PGAAS_URL").withValue("http://pgaas.infra-dev.svc.cluster.local:8080").endEnv()
				.addNewEnv().withName("ERS_KEY").withNewValueFrom().withNewSecretKeyRef("key", "falcon-ers-key", false)
				.endValueFrom().endEnv()
				.addNewEnvFrom().withNewConfigMapRef("falcon-config", false).endEnvFrom()
				.endContainer()
				.addNewVolume().withName("data").withNewPersistentVolumeClaim("falcon-data", false).endVolume()
				.addNewVolume().withName("ca").withNewConfigMap().withName("kube-root-ca.crt").endConfigMap().endVolume()
				.endSpec().withNewStatus().withPhase("Running").endStatus().build()).create();

		Topology t = new TopologyService(client, new ConnectionService(client)).topology(List.of("product-dev"));
		Set<String> ids = t.nodes().stream().map(TopologyNode::id).collect(Collectors.toSet());
		Set<String> edges = t.edges().stream().map(e -> e.from() + " -" + e.type() + "-> " + e.to()).collect(Collectors.toSet());

		assertTrue(ids.containsAll(Set.of("Deployment/product-dev/falcon", "ReplicaSet/product-dev/falcon-bbb",
				"Pod/product-dev/falcon-bbb-x", "Service/product-dev/falcon", "Secret/product-dev/falcon-ers-key",
				"ConfigMap/product-dev/falcon-config", "PersistentVolumeClaim/product-dev/falcon-data")), ids.toString());
		assertFalse(ids.contains("ConfigMap/product-dev/kube-root-ca.crt"), "Kubernetes' own CA ConfigMap is noise");
		assertFalse(ids.contains("Deployment/infra-dev/pgaas"), "other namespaces stay out");
		assertTrue(edges.containsAll(Set.of(
				"Deployment/product-dev/falcon -owns-> ReplicaSet/product-dev/falcon-bbb",
				"ReplicaSet/product-dev/falcon-bbb -owns-> Pod/product-dev/falcon-bbb-x",
				"Service/product-dev/falcon -selects-> Pod/product-dev/falcon-bbb-x",
				"Pod/product-dev/falcon-bbb-x -uses-> Secret/product-dev/falcon-ers-key",
				"Pod/product-dev/falcon-bbb-x -uses-> ConfigMap/product-dev/falcon-config",
				"Pod/product-dev/falcon-bbb-x -mounts-> PersistentVolumeClaim/product-dev/falcon-data",
				"Deployment/product-dev/falcon -connects-> Service/infra-dev/pgaas")), edges.toString());

		TopologyNode pgaas = t.nodes().stream().filter(n -> n.id().equals("Service/infra-dev/pgaas")).findFirst().orElseThrow();
		assertTrue(pgaas.outside(), "a Service reached outside the selection is added, marked outside");
		assertEquals("falcon", t.nodes().stream().filter(n -> n.kind().equals("Secret")).findFirst().orElseThrow().app());
		TopologyEdge secret = t.edges().stream().filter(e -> e.to().startsWith("Secret/")).findFirst().orElseThrow();
		assertEquals("env ERS_KEY", secret.label());
	}
}
