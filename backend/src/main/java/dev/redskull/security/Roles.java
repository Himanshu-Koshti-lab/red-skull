package dev.redskull.security;

import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;

/**
 * ADMIN may reveal Secret values and exec into containers; VIEWER sees pods, logs and declared env only.
 */
public final class Roles {
	public static final String ADMIN = "ADMIN";
	public static final String VIEWER = "VIEWER";

	private Roles() {
	}

	public static boolean currentUserIsAdmin() {
		Authentication auth = SecurityContextHolder.getContext().getAuthentication();
		return auth != null && auth.getAuthorities().stream()
				.anyMatch(a -> ("ROLE_" + ADMIN).equals(a.getAuthority()));
	}
}
