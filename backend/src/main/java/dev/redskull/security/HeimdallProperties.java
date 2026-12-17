package dev.redskull.security;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.List;
import java.util.Optional;

/**
 * "Sign in with Heimdall" (OpenID Connect), next to the password login. Off unless {@code clientSecret} is set.
 * <p>
 * {@code issuer} is Heimdall's address as browsers see it and as every token's {@code iss} says (in kind:
 * http://localhost:8196, the port-forward). {@code url} is where Red Skull itself reaches Heimdall for tokens and
 * keys (in kind: the Service, since a pod cannot reach the laptop's localhost); blank means the issuer.
 * <p>
 * Roles come from the Heimdall account id ({@code sub}): {@code admins} get ADMIN, {@code viewers} get VIEWER, and
 * anyone else is refused, even with a valid Heimdall account.
 */
@ConfigurationProperties(prefix = "redskull.heimdall")
public record HeimdallProperties(String issuer, String url, String clientId, String clientSecret, List<String> admins,
		List<String> viewers) {

	public HeimdallProperties {
		issuer = trim(issuer == null || issuer.isBlank() ? "http://localhost:8196" : issuer);
		url = url == null || url.isBlank() ? issuer : trim(url);
		clientId = clientId == null || clientId.isBlank() ? "red-skull" : clientId.trim();
		admins = clean(admins);
		viewers = clean(viewers);
	}

	public boolean enabled() {
		return clientSecret != null && !clientSecret.isBlank();
	}

	/** ADMIN or VIEWER for a Heimdall account id; empty when the account is on neither list. */
	public Optional<String> roleFor(String sub) {
		if (sub == null) {
			return Optional.empty();
		}
		if (admins.contains(sub)) {
			return Optional.of(Roles.ADMIN);
		}
		return viewers.contains(sub) ? Optional.of(Roles.VIEWER) : Optional.empty();
	}

	private static String trim(String url) {
		return url.trim().replaceAll("/+$", "");
	}

	private static List<String> clean(List<String> subs) {
		return subs == null ? List.of() : subs.stream().map(String::trim).filter(s -> !s.isEmpty()).toList();
	}
}
