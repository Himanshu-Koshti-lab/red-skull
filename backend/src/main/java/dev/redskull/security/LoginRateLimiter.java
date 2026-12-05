package dev.redskull.security;

import org.springframework.stereotype.Component;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Allows {@code rateLimitAttempts} sign-in / password-change attempts per client address within
 * {@code rateLimitWindowSeconds} (sliding window, in memory). It complements the per-account lockout:
 * the lockout stops guessing one account, this stops one client from trying many accounts.
 * <p>
 * The key is the TCP peer address, not {@code X-Forwarded-For}, which a client could set to anything.
 */
@Component
public class LoginRateLimiter {

	private final int maxAttempts;
	private final long windowMs;
	private final Map<String, Deque<Long>> attempts = new ConcurrentHashMap<>();

	public LoginRateLimiter(AuthProperties props) {
		this.maxAttempts = props.rateLimitAttempts();
		this.windowMs = props.rateLimitWindowSeconds() * 1000L;
	}

	/** Counts one attempt. @return 0 when allowed, else the seconds until the next attempt is allowed */
	public long tryAcquire(String client) {
		long now = System.currentTimeMillis();
		Deque<Long> q = attempts.computeIfAbsent(client == null ? "?" : client, k -> new ArrayDeque<>());
		synchronized (q) {
			while (!q.isEmpty() && q.peekFirst() <= now - windowMs) q.pollFirst();
			if (q.size() >= maxAttempts) {
				return Math.max(1, (q.peekFirst() + windowMs - now + 999) / 1000);
			}
			q.addLast(now);
		}
		if (attempts.size() > 10_000) cleanup(now); // keep memory bounded
		return 0;
	}

	private void cleanup(long now) {
		attempts.entrySet().removeIf(e -> {
			synchronized (e.getValue()) {
				return e.getValue().isEmpty() || e.getValue().peekLast() <= now - windowMs;
			}
		});
	}
}
