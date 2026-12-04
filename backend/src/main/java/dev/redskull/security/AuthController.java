package dev.redskull.security;

import jakarta.servlet.http.HttpSession;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

	public record Me(String username, List<String> roles, boolean admin, Instant loginAt, String ip,
			String userAgent, Instant previousLoginAt, String previousLoginIp, int failedAttemptsSincePrevious,
			Instant lastFailedAt, int sessionTimeoutSeconds, Instant sessionLastAccessed) {
	}

	/** The SPA calls this before POSTing (login/logout) and sends the token back in the given header. */
	@GetMapping("/csrf")
	public Map<String, String> csrf(CsrfToken token) {
		return Map.of("headerName", token.getHeaderName(), "token", token.getToken());
	}

	private static final long CHALLENGE_TTL_MS = 60_000;

	private final LoginEncryption encryption;
	private final DevAccounts devAccounts;

	public AuthController(LoginEncryption encryption, DevAccounts devAccounts) {
		this.encryption = encryption;
		this.devAccounts = devAccounts;
	}

	/** Development quick-login accounts; 404 unless the dev profile turned the feature on. */
	@GetMapping("/dev-accounts")
	public ResponseEntity<List<DevAccounts.Account>> devAccounts() {
		return devAccounts.enabled() ? ResponseEntity.ok(devAccounts.accounts()) : ResponseEntity.notFound().build();
	}

	/**
	 * Public key + single-use nonce for one login attempt. The browser encrypts {@code nonce\npassword}
	 * with the key, so the password never appears in the request (or in DevTools) in readable form.
	 */
	@GetMapping("/challenge")
	public Map<String, Object> challenge(HttpSession session) {
		String nonce = encryption.newNonce();
		session.setAttribute(EncryptedLoginFilter.NONCE, nonce);
		session.setAttribute(EncryptedLoginFilter.NONCE_EXPIRES, System.currentTimeMillis() + CHALLENGE_TTL_MS);
		return Map.of("publicKey", encryption.publicKey(), "nonce", nonce, "algorithm", "RSA-OAEP-256",
				"expiresInSeconds", CHALLENGE_TTL_MS / 1000);
	}

	@GetMapping("/me")
	public Me me(Authentication auth, HttpSession session) {
		List<String> roles = auth.getAuthorities().stream().map(GrantedAuthority::getAuthority)
				.filter(a -> a.startsWith("ROLE_")) // skip non-role authorities such as FACTOR_PASSWORD
				.map(a -> a.substring(5)).sorted().toList();
		LoginInfo info = (LoginInfo) session.getAttribute(SecurityConfig.LOGIN_INFO);
		if (info == null) {
			info = new LoginInfo(Instant.ofEpochMilli(session.getCreationTime()), null, null, null, null, 0, null);
		}
		return new Me(auth.getName(), roles, roles.contains(Roles.ADMIN), info.loginAt(), info.ip(),
				info.userAgent(), info.previousLoginAt(), info.previousLoginIp(), info.failedAttemptsSincePrevious(),
				info.lastFailedAt(), session.getMaxInactiveInterval(),
				Instant.ofEpochMilli(session.getLastAccessedTime()));
	}
}
