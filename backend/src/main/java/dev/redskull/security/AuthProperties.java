package dev.redskull.security;

import org.springframework.boot.context.properties.ConfigurationProperties;

import java.util.List;

/**
 * Users allowed to sign in. Passwords may be plain text (hashed at startup) or already encoded with an
 * id prefix such as {@code {bcrypt}$2a$...}. A blank password gets a random one, printed in the log.
 * <p>
 * {@code devQuickLogin} (development only!) lists the accounts and their passwords on the login page so
 * they can be used with one tap. Enabled by the {@code dev} Spring profile; never enable it in production.
 */
@ConfigurationProperties(prefix = "redskull.security")
public record AuthProperties(List<User> users, boolean devQuickLogin) {

	public AuthProperties {
		users = users == null ? List.of() : users;
	}

	public record User(String username, String password, List<String> roles) {
		public User {
			roles = roles == null || roles.isEmpty() ? List.of(Roles.VIEWER) : roles;
		}
	}
}
