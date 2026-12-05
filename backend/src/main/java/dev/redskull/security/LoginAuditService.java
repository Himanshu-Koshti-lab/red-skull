package dev.redskull.security;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.List;

/**
 * Sign-ins, failures, lockouts and password changes, per user, in the database (table {@code rs_login_event}),
 * so "previous login" and "failed attempts since" survive restarts.
 */
@Service
public class LoginAuditService {

	public enum Outcome {
		SUCCESS, BAD_PASSWORD, UNKNOWN_USER, LOCKED_OUT, LOCKED, RATE_LIMITED, PASSWORD_CHANGED,
		PASSWORD_CHANGE_FAILED;

		/** A failed attempt to get in (shown as "failed attempts since your previous login"). */
		public boolean failedSignIn() {
			return this == BAD_PASSWORD || this == LOCKED_OUT || this == LOCKED || this == RATE_LIMITED;
		}
	}

	public record LoginEvent(Instant at, Outcome outcome, String ip, String userAgent) {
		public boolean success() {
			return outcome == Outcome.SUCCESS;
		}
	}

	private final JdbcClient jdbc;

	public LoginAuditService(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	public void record(String username, String ip, String userAgent, Outcome outcome) {
		if (username == null || username.isBlank()) return;
		jdbc.sql("INSERT INTO rs_login_event (username, outcome, ip, user_agent) VALUES (:u, :o, :ip, :ua)")
				.param("u", truncate(username, 64)).param("o", outcome.name())
				.param("ip", truncate(ip, 64)).param("ua", truncate(userAgent, 512))
				.update();
	}

	/** Newest first. */
	public List<LoginEvent> history(String username, int limit) {
		return jdbc.sql("""
				SELECT at, outcome, ip, user_agent FROM rs_login_event
				WHERE username = :u ORDER BY at DESC, id DESC LIMIT :n""")
				.param("u", username).param("n", Math.max(1, Math.min(limit, 200)))
				.query((rs, i) -> new LoginEvent(rs.getTimestamp(1).toInstant(), Outcome.valueOf(rs.getString(2)),
						rs.getString(3), rs.getString(4)))
				.list();
	}

	private static String truncate(String s, int max) {
		return s == null || s.length() <= max ? s : s.substring(0, max);
	}
}
