package dev.redskull.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.Map;

/**
 * Runs just before Spring's form-login filter on {@code POST /api/auth/login}. It requires an encrypted
 * {@code credential} field (no plain {@code password}), checks the single-use nonce stored in the session,
 * and hands the decrypted password on to the normal authentication through a request wrapper. The
 * plain-text password exists only inside this server process.
 */
public class EncryptedLoginFilter extends OncePerRequestFilter {

	static final String NONCE = "redskull.login.nonce";
	static final String NONCE_EXPIRES = "redskull.login.nonceExpires";

	private final LoginEncryption encryption;
	private final LoginAuditService audit;

	public EncryptedLoginFilter(LoginEncryption encryption, LoginAuditService audit) {
		this.encryption = encryption;
		this.audit = audit;
	}

	@Override
	protected boolean shouldNotFilter(HttpServletRequest request) {
		return !("POST".equals(request.getMethod()) && "/api/auth/login".equals(request.getServletPath()));
	}

	@Override
	protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
			throws ServletException, IOException {
		if (req.getParameter("password") != null) {
			reject(res, "plaintext_password", "Plain-text passwords are not accepted. Use the encrypted login.");
			return;
		}
		String credential = req.getParameter("credential");
		HttpSession session = req.getSession(false);
		String expected = session == null ? null : (String) session.getAttribute(NONCE);
		Long expires = session == null ? null : (Long) session.getAttribute(NONCE_EXPIRES);
		if (session != null) { // single use, whatever happens next
			session.removeAttribute(NONCE);
			session.removeAttribute(NONCE_EXPIRES);
		}
		if (credential == null || expected == null || expires == null || System.currentTimeMillis() > expires) {
			reject(res, "challenge_expired", "Login challenge missing or expired. Please try again.");
			return;
		}
		LoginEncryption.Decrypted d;
		try {
			d = encryption.decrypt(credential);
		} catch (IllegalArgumentException e) {
			reject(res, "bad_credential", "Could not read the encrypted credential.");
			return;
		}
		if (!MessageDigest.isEqual(d.nonce().getBytes(StandardCharsets.UTF_8),
				expected.getBytes(StandardCharsets.UTF_8))) {
			audit.record(req.getParameter("username"), SecurityConfig.clientIp(req), req.getHeader("User-Agent"),
					false);
			reject(res, "replayed", "Login challenge does not match. Please try again.");
			return;
		}
		chain.doFilter(new PasswordRequest(req, d.password()), res);
	}

	private static void reject(HttpServletResponse res, String code, String message) throws IOException {
		res.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
		res.setContentType("application/json");
		res.getOutputStream().write(("{\"error\":\"" + code + "\",\"message\":\"" + message + "\"}")
				.getBytes(StandardCharsets.UTF_8));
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
