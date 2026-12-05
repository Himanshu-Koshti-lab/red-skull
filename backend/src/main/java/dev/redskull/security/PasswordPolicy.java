package dev.redskull.security;

import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.Locale;

/** Rules for a new password. Kept short on purpose: length matters most (NIST SP 800-63B). */
@Component
public class PasswordPolicy {

	/** RSA-2048 OAEP-SHA256 carries at most 190 bytes; the 48-character nonce and a newline take 49. */
	static final int MAX_BYTES = 140;

	private final int minLength;

	public PasswordPolicy(AuthProperties props) {
		this.minLength = props.minPasswordLength();
	}

	public int minLength() {
		return minLength;
	}

	/** @return why the password is refused, or null when it is fine */
	public String check(String username, String current, String next) {
		if (next == null || next.codePointCount(0, next.length()) < minLength) {
			return "The new password must be at least " + minLength + " characters.";
		}
		if (next.getBytes(StandardCharsets.UTF_8).length > MAX_BYTES) {
			return "The new password is too long (at most " + MAX_BYTES + " bytes).";
		}
		if (next.equals(current)) return "The new password must be different from the current one.";
		if (next.isBlank() || next.chars().distinct().count() < 4) return "The new password is too simple.";
		if (username != null && next.toLowerCase(Locale.ROOT).contains(username.toLowerCase(Locale.ROOT))) {
			return "The new password must not contain your username.";
		}
		return null;
	}
}
