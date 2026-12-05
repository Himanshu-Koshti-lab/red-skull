package dev.redskull.security;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;

import java.security.SecureRandom;
import java.util.Locale;

/**
 * Creates the configured seed users ({@code redskull.security.users}) that are not in the database yet.
 * Existing users are left alone: their password is whatever they last set.
 */
@Component
public class UserSeeder implements ApplicationRunner {

	private static final Logger log = LoggerFactory.getLogger(UserSeeder.class);

	private final AuthProperties props;
	private final UserStore store;
	private final PasswordEncoder encoder;
	private final DevAccounts devAccounts;

	public UserSeeder(AuthProperties props, UserStore store, PasswordEncoder encoder, DevAccounts devAccounts) {
		this.props = props;
		this.store = store;
		this.encoder = encoder;
		this.devAccounts = devAccounts;
	}

	@Override
	public void run(ApplicationArguments args) {
		int created = 0;
		for (AuthProperties.User u : props.users()) {
			if (u.username() == null || u.username().isBlank()) continue;
			String role = u.roles().getFirst().toUpperCase(Locale.ROOT);
			String password = u.password();
			var existing = store.find(u.username());
			if (existing.isPresent()) {
				// Dev quick-login offers the seed password only while it still works.
				if (password != null && !password.isBlank() && !password.startsWith("{")
						&& encoder.matches(password, existing.get().passwordHash())) {
					devAccounts.add(u.username(), u.roles(), password);
				}
				continue;
			}
			boolean generated = password == null || password.isBlank();
			if (generated) password = randomPassword();
			boolean preHashed = password.startsWith("{bcrypt}");
			if (store.createIfMissing(u.username(), preHashed ? password : encoder.encode(password), role)) {
				created++;
				if (generated) {
					log.warn("Created user '{}' ({}) with generated password: {}   (shown once; set "
							+ "REDSKULL_{}_PASSWORD before the first start to choose it)", u.username(), role, password,
							u.username().toUpperCase(Locale.ROOT));
				} else {
					log.info("Created user '{}' ({}) from configuration", u.username(), role);
				}
				if (!preHashed) devAccounts.add(u.username(), u.roles(), password);
			}
		}
		if (store.count() == 0) {
			throw new IllegalStateException("No users in the database and none configured under redskull.security.users");
		}
		if (created > 0) log.info("{} user(s) created; {} in the database", created, store.count());
	}

	private static String randomPassword() {
		String alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
		SecureRandom rnd = new SecureRandom();
		StringBuilder sb = new StringBuilder();
		for (int i = 0; i < 16; i++) sb.append(alphabet.charAt(rnd.nextInt(alphabet.length())));
		return sb.toString();
	}
}
