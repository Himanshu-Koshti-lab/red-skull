package dev.redskull.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * @param allowSecretReveal whether the UI may request decoded Secret values for env vars
 * @param allowExec         whether "runtime env" (exec `env` inside the container) is enabled
 * @param maxLogLines       upper bound for the tail size a client can request
 * @param allowActions      whether ADMINs may restart workloads, delete pods and scale (write actions)
 */
@ConfigurationProperties(prefix = "redskull")
public record RedSkullProperties(boolean allowSecretReveal, boolean allowExec, int maxLogLines, boolean allowActions) {
	public RedSkullProperties {
		if (maxLogLines <= 0) {
			maxLogLines = 5000;
		}
	}
}
