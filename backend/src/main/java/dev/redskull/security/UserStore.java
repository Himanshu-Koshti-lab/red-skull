package dev.redskull.security;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;

/** Users in the database (table {@code rs_user}). Only bcrypt hashes are stored, never passwords. */
@Repository
public class UserStore {

	public record StoredUser(String username, String passwordHash, String role, int failedAttempts,
			Instant lockedUntil, Instant passwordChangedAt) {

		public boolean lockedAt(Instant now) {
			return lockedUntil != null && lockedUntil.isAfter(now);
		}
	}

	private final JdbcClient jdbc;

	public UserStore(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	public Optional<StoredUser> find(String username) {
		if (username == null || username.isBlank()) return Optional.empty();
		return jdbc.sql("""
				SELECT username, password_hash, role, failed_attempts, locked_until, password_changed_at
				FROM rs_user WHERE username = :u""")
				.param("u", username)
				.query((rs, i) -> new StoredUser(rs.getString(1), rs.getString(2), rs.getString(3), rs.getInt(4),
						instant(rs.getTimestamp(5)), instant(rs.getTimestamp(6))))
				.optional();
	}

	public long count() {
		return jdbc.sql("SELECT count(*) FROM rs_user").query(Long.class).single();
	}

	/** Creates the user unless it exists. @return true when it was created */
	public boolean createIfMissing(String username, String passwordHash, String role) {
		return jdbc.sql("""
				INSERT INTO rs_user (username, password_hash, role) VALUES (:u, :h, :r)
				ON CONFLICT (username) DO NOTHING""")
				.param("u", username).param("h", passwordHash).param("r", role)
				.update() == 1;
	}

	/**
	 * Counts a wrong password. Reaching {@code max} in a row locks the account for {@code lockMinutes} and
	 * starts the count again, so the next lock needs another {@code max} failures.
	 *
	 * @return the lock end when this failure locked the account, else empty
	 */
	public Optional<Instant> registerFailure(String username, int max, int lockMinutes) {
		return jdbc.sql("""
				UPDATE rs_user SET
				  locked_until    = CASE WHEN failed_attempts + 1 >= :max
				                         THEN now() + make_interval(mins => :mins) ELSE locked_until END,
				  failed_attempts = CASE WHEN failed_attempts + 1 >= :max THEN 0 ELSE failed_attempts + 1 END
				WHERE username = :u
				RETURNING locked_until""")
				.param("u", username).param("max", max).param("mins", lockMinutes)
				.query((rs, i) -> instant(rs.getTimestamp(1)))
				.optional()
				.filter(until -> until != null && until.isAfter(Instant.now()));
	}

	public void registerSuccess(String username) {
		jdbc.sql("UPDATE rs_user SET failed_attempts = 0, locked_until = NULL WHERE username = :u")
				.param("u", username).update();
	}

	public void changePassword(String username, String passwordHash) {
		jdbc.sql("""
				UPDATE rs_user SET password_hash = :h, password_changed_at = now(), failed_attempts = 0
				WHERE username = :u""")
				.param("u", username).param("h", passwordHash).update();
	}

	private static Instant instant(Timestamp t) {
		return t == null ? null : t.toInstant();
	}
}
