package dev.redskull.security;

import jakarta.servlet.http.HttpServletResponse;

import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** JSON error bodies for the auth endpoints: {@code {"error": code, "message": text}}. */
final class AuthErrors {

	private AuthErrors() {
	}

	static void write(HttpServletResponse res, int status, String code, String message) throws IOException {
		res.setStatus(status);
		res.setContentType("application/json");
		res.getOutputStream().write(("{\"error\":\"" + code + "\",\"message\":\"" + message.replace("\"", "'") + "\"}")
				.getBytes(StandardCharsets.UTF_8));
	}

	static void tooManyRequests(HttpServletResponse res, long retryAfterSeconds) throws IOException {
		res.setHeader("Retry-After", Long.toString(retryAfterSeconds));
		write(res, 429, "rate_limited", "Too many attempts from this address. Try again in " + human(retryAfterSeconds)
				+ ".");
	}

	static String human(long seconds) {
		if (seconds < 60) return seconds + " s";
		long m = (seconds + 59) / 60;
		return m + " min";
	}
}
