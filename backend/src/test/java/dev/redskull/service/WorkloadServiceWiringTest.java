package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.server.mock.EnableKubernetesMockClient;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import static org.assertj.core.api.Assertions.assertThat;

/** Spring must be able to build WorkloadService (it has a second, test-only constructor). */
@EnableKubernetesMockClient
class WorkloadServiceWiringTest {

	KubernetesClient client;

	@Test
	void springPicksThePublicConstructor() {
		new ApplicationContextRunner()
				.withBean(KubernetesClient.class, () -> client)
				.withBean(RedSkullProperties.class, () -> new RedSkullProperties(false, false, 5000, true, null, null))
				.withBean(ActionAuditService.class, () -> new ActionAuditService(null))
				.withBean(WorkloadService.class)
				.run(ctx -> {
					assertThat(ctx).hasNotFailed();
					assertThat(ctx).hasSingleBean(WorkloadService.class);
				});
	}
}
