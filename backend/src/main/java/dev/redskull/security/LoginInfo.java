package dev.redskull.security;

import java.io.Serializable;
import java.time.Instant;
import java.util.List;

/** Stored in the HTTP session at sign-in: this session's login plus what preceded it. */
public record LoginInfo(Instant loginAt, String ip, String userAgent, Instant previousLoginAt, String previousLoginIp,
		int failedAttemptsSincePrevious, Instant lastFailedAt) implements Serializable {

	static LoginInfo from(List<LoginAuditService.LoginEvent> before, String ip, String userAgent) {
		Instant prevAt = null;
		String prevIp = null;
		int failed = 0;
		Instant lastFailed = null;
		for (var e : before) { // newest first
			if (e.success()) {
				prevAt = e.at();
				prevIp = e.ip();
				break;
			}
			if (e.outcome().failedSignIn()) {
				failed++;
				if (lastFailed == null) lastFailed = e.at();
			}
		}
		return new LoginInfo(Instant.now(), ip, userAgent, prevAt, prevIp, failed, lastFailed);
	}
}
