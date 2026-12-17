package dev.redskull.security;

import dev.redskull.security.LoginAuditService.Outcome;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/auth")
public class AuthController {

	private static final Logger log = LoggerFactory.getLogger(AuthController.class);

	public record Policy(int maxFailedAttempts, int lockMinutes, int minPasswordLength, int rateLimitAttempts,
			int rateLimitWindowSeconds) {
	}

	public record Me(String username, List<String> roles, boolean admin, Instant loginAt, String ip,
			String userAgent, Instant previousLoginAt, String previousLoginIp, int failedAttemptsSincePrevious,
			Instant lastFailedAt, int sessionTimeoutSeconds, Instant sessionLastAccessed, Instant passwordChangedAt,
			Policy policy, String provider) {
	}

	/** What the login page offers besides the password form. */
	public record Options(boolean heimdall) {
	}

	public record HistoryEntry(Instant at, String outcome, String ip, String userAgent) {
	}

	private final LoginEncryption encryption;
	private final DevAccounts devAccounts;
	private final UserStore users;
	private final LoginAuditService audit;
	private final LoginRateLimiter rateLimiter;
	private final PasswordPolicy passwordPolicy;
	private final PasswordEncoder encoder;
	private final AuthProperties props;
	private final HeimdallProperties heimdall;

	public AuthController(LoginEncryption encryption, DevAccounts devAccounts, UserStore users,
			LoginAuditService audit, LoginRateLimiter rateLimiter, PasswordPolicy passwordPolicy,
			PasswordEncoder encoder, AuthProperties props, HeimdallProperties heimdall) {
		this.encryption = encryption;
		this.devAccounts = devAccounts;
		this.users = users;
		this.audit = audit;
		this.rateLimiter = rateLimiter;
		this.passwordPolicy = passwordPolicy;
		this.encoder = encoder;
		this.props = props;
		this.heimdall = heimdall;
	}

	@GetMapping("/options")
	public Options options() {
		return new Options(heimdall.enabled());
	}

	/** The SPA calls this before POSTing (login/logout) and sends the token back in the given header. */
	@GetMapping("/csrf")
	public Map<String, String> csrf(CsrfToken token) {
		return Map.of("headerName", token.getHeaderName(), "token", token.getToken());
	}

	/** Development quick-login accounts; 404 unless the dev profile turned the feature on. */
	@GetMapping("/dev-accounts")
	public ResponseEntity<List<DevAccounts.Account>> devAccounts() {
		return devAccounts.enabled() ? ResponseEntity.ok(devAccounts.accounts()) : ResponseEntity.notFound().build();
	}

	/**
	 * Public key + single-use nonce for one sign-in or password change. The browser encrypts
	 * {@code nonce\npassword} with the key, so a password never appears in a request (or in DevTools) in
	 * readable form.
	 */
	@GetMapping("/challenge")
	public Map<String, Object> challenge(HttpSession session) {
		String nonce = encryption.newNonce();
		LoginChallenge.issue(session, nonce);
		return Map.of("publicKey", encryption.publicKey(), "nonce", nonce, "algorithm", "RSA-OAEP-256",
				"expiresInSeconds", LoginChallenge.TTL_MS / 1000);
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
		boolean viaHeimdall = HeimdallSignIn.isHeimdall(auth);
		Instant changed = viaHeimdall ? null
				: users.find(auth.getName()).map(UserStore.StoredUser::passwordChangedAt).orElse(null);
		return new Me(auth.getName(), roles, roles.contains(Roles.ADMIN), info.loginAt(), info.ip(),
				info.userAgent(), info.previousLoginAt(), info.previousLoginIp(), info.failedAttemptsSincePrevious(),
				info.lastFailedAt(), session.getMaxInactiveInterval(),
				Instant.ofEpochMilli(session.getLastAccessedTime()), changed,
				new Policy(props.maxFailedAttempts(), props.lockMinutes(), passwordPolicy.minLength(),
						props.rateLimitAttempts(), props.rateLimitWindowSeconds()),
				viaHeimdall ? "heimdall" : "password");
	}

	/** The signed-in user's own sign-in history, newest first. */
	@GetMapping("/history")
	public List<HistoryEntry> history(Authentication auth, @RequestParam(defaultValue = "15") int limit) {
		return audit.history(auth.getName(), limit).stream()
				.map(e -> new HistoryEntry(e.at(), e.outcome().name(), e.ip(), e.userAgent())).toList();
	}

	/**
	 * Changes the signed-in user's password. Both passwords arrive RSA-encrypted with the same single-use
	 * nonce from {@code /challenge}: {@code current} and {@code next} are ciphertexts, never plain text.
	 * A wrong current password counts towards the lockout like a failed sign-in.
	 */
	@PostMapping("/password")
	public void changePassword(@RequestParam(required = false) String current,
			@RequestParam(required = false) String next, Authentication auth, HttpServletRequest req,
			HttpServletResponse res) throws IOException {
		if (HeimdallSignIn.isHeimdall(auth)) {
			AuthErrors.write(res, 400, "heimdall_account", "Your password is managed by Heimdall: change it there.");
			return;
		}
		String username = auth.getName();
		String ip = SecurityConfig.clientIp(req);
		String ua = req.getHeader("User-Agent");
		long retryAfter = rateLimiter.tryAcquire(req.getRemoteAddr());
		if (retryAfter > 0) {
			audit.record(username, ip, ua, Outcome.RATE_LIMITED);
			AuthErrors.tooManyRequests(res, retryAfter);
			return;
		}
		if (req.getParameter("password") != null || req.getParameter("newPassword") != null) {
			AuthErrors.write(res, 400, "plaintext_password", "Plain-text passwords are not accepted.");
			return;
		}
		String expected = LoginChallenge.take(req.getSession(false));
		if (current == null || next == null || expected == null) {
			AuthErrors.write(res, 400, "challenge_expired", "Challenge missing or expired. Please try again.");
			return;
		}
		LoginEncryption.Decrypted cur;
		LoginEncryption.Decrypted nxt;
		try {
			cur = encryption.decrypt(current);
			nxt = encryption.decrypt(next);
		} catch (IllegalArgumentException e) {
			AuthErrors.write(res, 400, "bad_credential", "Could not read the encrypted passwords.");
			return;
		}
		if (!LoginChallenge.matches(expected, cur.nonce()) || !LoginChallenge.matches(expected, nxt.nonce())) {
			AuthErrors.write(res, 400, "replayed", "Challenge does not match. Please try again.");
			return;
		}
		Optional<UserStore.StoredUser> user = users.find(username);
		if (user.isEmpty()) {
			AuthErrors.write(res, 401, "unknown_user", "Your account no longer exists.");
			return;
		}
		if (!encoder.matches(cur.password(), user.get().passwordHash())) {
			Optional<Instant> locked = users.registerFailure(username, props.maxFailedAttempts(), props.lockMinutes());
			audit.record(username, ip, ua, locked.isPresent() ? Outcome.LOCKED_OUT : Outcome.PASSWORD_CHANGE_FAILED);
			if (locked.isPresent()) {
				log.warn("Account '{}' locked after wrong current passwords on password change (from {})", username, ip);
				req.getSession().invalidate();
				AuthErrors.write(res, 401, "locked", "Too many wrong passwords. " + SecurityConfig.lockedMessage(locked.get()));
				return;
			}
			AuthErrors.write(res, 400, "wrong_password", "The current password is wrong.");
			return;
		}
		String problem = passwordPolicy.check(username, cur.password(), nxt.password());
		if (problem != null) {
			AuthErrors.write(res, 400, "weak_password", problem);
			return;
		}
		users.changePassword(username, encoder.encode(nxt.password()));
		devAccounts.remove(username);
		audit.record(username, ip, ua, Outcome.PASSWORD_CHANGED);
		req.changeSessionId();
		log.info("User '{}' changed their password", username);
		res.setStatus(HttpServletResponse.SC_NO_CONTENT);
	}
}
