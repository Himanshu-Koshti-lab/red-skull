package dev.redskull.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;

/**
 * Every write action (restart, delete pod, scale), successful or not, in table {@code rs_action_event} and in the
 * server log: who, when, what, on which object, and the error if it failed.
 */
@Service
public class ActionAuditService {

	private static final Logger log = LoggerFactory.getLogger(ActionAuditService.class);

	private final JdbcClient jdbc;

	public ActionAuditService(JdbcClient jdbc) {
		this.jdbc = jdbc;
	}

	public void record(String username, String action, String namespace, String kind, String name, String detail,
			String error) {
		boolean ok = error == null;
		String extra = detail == null ? "" : " " + detail;
		if (ok) log.info("action {} by {} on {} {}/{}{}", action, username, kind, namespace, name, extra);
		else log.warn("action {} by {} on {} {}/{}{} FAILED: {}", action, username, kind, namespace, name, extra, error);
		jdbc.sql("""
				INSERT INTO rs_action_event (username, action, namespace, kind, name, detail, outcome, error)
				VALUES (:u, :a, :ns, :k, :n, :d, :o, :e)""")
				.param("u", cut(username, 64)).param("a", action).param("ns", cut(namespace, 253))
				.param("k", kind).param("n", cut(name, 253)).param("d", cut(detail, 512))
				.param("o", ok ? "OK" : "FAILED").param("e", cut(error, 1024))
				.update();
	}

	private static String cut(String s, int max) {
		return s == null || s.length() <= max ? s : s.substring(0, max);
	}
}
