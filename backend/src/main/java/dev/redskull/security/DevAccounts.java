package dev.redskull.security;

import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * Plain-text dev credentials for the login page's quick-login buttons. Only filled when
 * {@code redskull.security.dev-quick-login=true}, and only with seed passwords that still match the stored
 * hash; otherwise passwords are never kept after hashing. A user who changes their password is removed.
 */
public class DevAccounts {

	public record Account(String username, List<String> roles, String password) {
	}

	private final boolean enabled;
	private final List<Account> accounts = new CopyOnWriteArrayList<>();

	public DevAccounts(boolean enabled) {
		this.enabled = enabled;
	}

	public boolean enabled() {
		return enabled;
	}

	void add(String username, List<String> roles, String plainPassword) {
		if (enabled) accounts.add(new Account(username, roles, plainPassword));
	}

	void remove(String username) {
		accounts.removeIf(a -> a.username().equals(username));
	}

	public List<Account> accounts() {
		return enabled ? List.copyOf(accounts) : List.of();
	}
}
