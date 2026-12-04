package dev.redskull.config;

import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.KubernetesClientBuilder;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
public class KubernetesConfig {

	/**
	 * Auto-detects configuration: in-cluster service account when running inside a pod,
	 * otherwise ~/.kube/config (current context) or $KUBECONFIG.
	 */
	@Bean(destroyMethod = "close")
	public KubernetesClient kubernetesClient() {
		return new KubernetesClientBuilder().build();
	}
}
