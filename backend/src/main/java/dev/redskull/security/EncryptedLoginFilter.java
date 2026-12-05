package dev.redskull.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.Map;

/**
 * Runs just before Spring's form-login filter on {@code POST /api/auth/login}. It applies the per-client rate
 * limit, requires an encrypted {@code credential} field (no plain {@code password}), checks the single-use
 * nonce stored in the session, and hands the decrypted password on to the normal authentication through a
 * request wrapper. The plain-text password exists only inside this server process.
 */
public class EncryptedLoginFilter extends OncePerRequestFilter {

	private final LoginEncryption encryption;
	private final LoginAuditService audit;
	private final LoginRateLimiter rateLimiter;

	public EncryptedLoginFilter(LoginEncryption encryption, LoginAuditService audit, LoginRateLimiter rateLimiter) {
		this.encryption = encryption;
		this.audit = audit;
		this.rateLimiter = rateLimiter;
	}

	@Override
	protected boolean shouldNotFilter(HttpServletRequest request) {
		return !("POST".equals(request.getMethod()) && "/api/auth/login".equals(request.getServletPath()));
	}

	@Override
	protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
			throws ServletException, IOException {
		String username = req.getParameter("username");
		long retryAfter = rateLimiter.tryAcquire(req.getRemoteAddr());
		if (retryAfter > 0) {
			audit.record(username, SecurityConfig.clientIp(req), req.getHeader("User-Agent"),
					LoginAuditService.Outcome.RATE_LIMITED);
			AuthErrors.tooManyRequests(res, retryAfter);
			return;
		}
		if (req.getParameter("password") != null) {
			AuthErrors.write(res, 400, "plaintext_password",
					"Plain-text passwords are not accepted. Use the encrypted login.");
			return;
		}
		String credential = req.getParameter("credential");
		String expected = LoginChallenge.take(req.getSession(false)); // single use, whatever happens next
		if (credential == null || expected == null) {
			AuthErrors.write(res, 401, "challenge_expired", "Login challenge missing or expired. Please try again.");
			return;
		}
		LoginEncryption.Decrypted d;
		try {
			d = encryption.decrypt(credential);
		} catch (IllegalArgumentException e) {
			AuthErrors.write(res, 400, "bad_credential", "Could not read the encrypted credential.");
			return;
		}
		if (!LoginChallenge.matches(expected, d.nonce())) {
			AuthErrors.write(res, 401, "replayed", "Login challenge does not match. Please try again.");
			return;
		}
		chain.doFilter(new PasswordRequest(req, d.password()), res);
	}

	/** Exposes the decrypted password as the {@code password} parameter and hides {@code credential}. */
	private static final class PasswordRequest extends HttpServletRequestWrapper {
		private final Map<String, String[]> params;

		PasswordRequest(HttpServletRequest req, String password) {
			super(req);
			Map<String, String[]> p = new HashMap<>(req.getParameterMap());
			p.remove("credential");
			p.put("password", new String[] {password});
			this.params = Collections.unmodifiableMap(p);
		}

		@Override
		public String getParameter(String name) {
			String[] v = params.get(name);
			return v == null || v.length == 0 ? null : v[0];
		}

		@Override
		public Map<String, String[]> getParameterMap() {
			return params;
		}

		@Override
		public Enumeration<String> getParameterNames() {
			return Collections.enumeration(params.keySet());
		}

		@Override
		public String[] getParameterValues(String name) {
			return params.get(name);
		}
	}
}
