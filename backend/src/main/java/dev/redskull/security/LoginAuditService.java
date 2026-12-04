package dev.redskull.security;

import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Remembers sign-ins and failed attempts per user, in memory (cleared on restart), so the landing page can
 * show "previous login" and "failed attempts since your last login".
 */
@Service
public class LoginAuditService {

	private static final int HISTORY = 20;

	public record LoginEvent(Instant at, String ip, String userAgent, boolean success) {
	}

	private final Map<String, Deque<LoginEvent>> history = new ConcurrentHashMap<>();

	public void record(String username, String ip, String userAgent, boolean success) {
		if (username == null || username.isBlank()) return;
		Deque<LoginEvent> events = history.computeIfAbsent(username, u -> new ArrayDeque<>());
		synchronized (events) {
			events.addFirst(new LoginEvent(Instant.now(), ip, userAgent, success));
			while (events.size() > HISTORY) events.removeLast();
		}
	}

	/** Newest first. */
	public List<LoginEvent> history(String username) {
		Deque<LoginEvent> events = history.get(username);
		if (events == null) return List.of();
		synchronized (events) {
			return new ArrayList<>(events);
		}
	}
}
