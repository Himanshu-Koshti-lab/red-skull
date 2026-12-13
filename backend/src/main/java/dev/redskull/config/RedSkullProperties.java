package dev.redskull.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.List;

/**
 * @param allowSecretReveal whether the UI may request decoded Secret values for env vars
 * @param allowExec         whether "runtime env" (exec `env` inside the container) is enabled
 * @param maxLogLines       upper bound for the tail size a client can request
 * @param allowActions      whether ADMINs may restart workloads, delete pods and scale (write actions)
 * @param defaultNamespaces namespaces the console selects when the URL names none (those that exist); empty = all
 * @param localPorts        the local port each Service is port-forwarded to, as {@code namespace/service=port}
 *                          (the list's Port column, main apps only); a Service's {@code redskull.dev/local-port} annotation wins
 */
@ConfigurationProperties(prefix = "redskull")
public record RedSkullProperties(boolean allowSecretReveal, boolean allowExec, int maxLogLines, boolean allowActions,
		List<String> defaultNamespaces, List<String> localPorts) {
	public RedSkullProperties {
		if (maxLogLines <= 0) {
			maxLogLines = 5000;
		}
		defaultNamespaces = defaultNamespaces == null ? List.of()
				: defaultNamespaces.stream().map(String::trim).filter(s -> !s.isEmpty()).toList();
		localPorts = localPorts == null ? List.of() : localPorts.stream().map(String::trim).filter(s -> !s.isEmpty()).toList();
	}
}
