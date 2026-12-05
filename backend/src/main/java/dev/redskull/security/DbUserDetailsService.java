package dev.redskull.security;

import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;

import java.time.Instant;

/**
 * Loads users from {@code rs_user}. A locked account comes back with {@code accountLocked}, so Spring
 * refuses it with a {@code LockedException} <i>before</i> checking the password: guessing stays useless
 * while the lock lasts.
 */
@Service
public class DbUserDetailsService implements UserDetailsService {

	private final UserStore store;

	public DbUserDetailsService(UserStore store) {
		this.store = store;
	}

	@Override
	public UserDetails loadUserByUsername(String username) {
		UserStore.StoredUser u = store.find(username).orElseThrow(() -> new UsernameNotFoundException(username));
		return User.withUsername(u.username())
				.password(u.passwordHash())
				.roles(u.role())
				.accountLocked(u.lockedAt(Instant.now()))
				.build();
	}
}
