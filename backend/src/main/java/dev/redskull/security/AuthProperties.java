package dev.redskull.security;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.List;

/**
 * Sign-in settings.
 * <p>
 * {@code users} are the <b>seed</b> accounts: each one is created in the database the first time Red Skull
 * starts with it, with a bcrypt hash of the configured password (plain text, or already {@code {bcrypt}...}).
 * A blank password gets a random one, printed in the log once. After that the database is the source of
 * truth: changing the env var does not change an existing user's password; users change it themselves.
 * <p>
 * {@code maxFailedAttempts} wrong passwords in a row lock the account for {@code lockMinutes}.
 * {@code rateLimitAttempts} sign-in / password-change attempts per client address are allowed within
 * {@code rateLimitWindowSeconds}; more get {@code 429 Too Many Requests}.
 * <p>
 * {@code devQuickLogin} (development only!) lists the seed accounts and their passwords on the login page.
 * Enabled by the {@code dev} Spring profile; never enable it in production.
 */
@ConfigurationProperties(prefix = "redskull.security")
public record AuthProperties(List<User> users, boolean devQuickLogin, int maxFailedAttempts, int lockMinutes,
		int rateLimitAttempts, int rateLimitWindowSeconds, int minPasswordLength) {

	public AuthProperties {
		users = users == null ? List.of() : users;
		maxFailedAttempts = maxFailedAttempts > 0 ? maxFailedAttempts : 5;
		lockMinutes = lockMinutes > 0 ? lockMinutes : 15;
		rateLimitAttempts = rateLimitAttempts > 0 ? rateLimitAttempts : 10;
		rateLimitWindowSeconds = rateLimitWindowSeconds > 0 ? rateLimitWindowSeconds : 300;
		minPasswordLength = minPasswordLength > 0 ? minPasswordLength : 12;
	}

	public record User(String username, String password, List<String> roles) {
		public User {
			roles = roles == null || roles.isEmpty() ? List.of(Roles.VIEWER) : roles;
		}
	}
}
