package dev.redskull.security;

import jakarta.servlet.http.HttpSession;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * The single-use nonce the browser must encrypt together with a password (sign-in and password change).
 * {@link #issue} stores it in the session; {@link #take} removes it whatever happens, so each nonce works once.
 */
final class LoginChallenge {

	static final String NONCE = "redskull.login.nonce";
	static final String NONCE_EXPIRES = "redskull.login.nonceExpires";
	static final long TTL_MS = 60_000;

	private LoginChallenge() {
	}

	static void issue(HttpSession session, String nonce) {
		session.setAttribute(NONCE, nonce);
		session.setAttribute(NONCE_EXPIRES, System.currentTimeMillis() + TTL_MS);
	}

	/** @return the session's unexpired nonce, or null; either way it is gone afterwards */
	static String take(HttpSession session) {
		if (session == null) return null;
		String nonce = (String) session.getAttribute(NONCE);
		Long expires = (Long) session.getAttribute(NONCE_EXPIRES);
		session.removeAttribute(NONCE);
		session.removeAttribute(NONCE_EXPIRES);
		return nonce == null || expires == null || System.currentTimeMillis() > expires ? null : nonce;
	}

	static boolean matches(String expected, String actual) {
		return expected != null && actual != null && MessageDigest.isEqual(expected.getBytes(StandardCharsets.UTF_8),
				actual.getBytes(StandardCharsets.UTF_8));
	}
}
