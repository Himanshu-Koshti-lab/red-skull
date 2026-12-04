package dev.redskull.service;

import dev.redskull.config.RedSkullProperties;
import io.fabric8.kubernetes.client.KubernetesClient;
import io.fabric8.kubernetes.client.dsl.LogWatch;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

@Service
public class LogService {

	private static final Logger log = LoggerFactory.getLogger(LogService.class);
	/** Lines are sent in small batches so a large initial tail doesn't produce thousands of SSE frames. */
	private static final int BATCH_LINES = 200;
	private static final long BATCH_MILLIS = 150;

	private final KubernetesClient client;
	private final PodService podService;
	private final RedSkullProperties props;

	public LogService(KubernetesClient client, PodService podService, RedSkullProperties props) {
		this.client = client;
		this.podService = podService;
		this.props = props;
	}

	public String logs(String ns, String pod, String container, int tail, boolean previous, boolean timestamps) {
		podService.getContainer(podService.getPod(ns, pod), container);
		var c = client.pods().inNamespace(ns).withName(pod).inContainer(container);
		int lines = clamp(tail);
		if (previous) {
			return timestamps ? c.usingTimestamps().terminated().tailingLines(lines).getLog()
					: c.terminated().tailingLines(lines).getLog();
		}
		return timestamps ? c.usingTimestamps().tailingLines(lines).getLog() : c.tailingLines(lines).getLog();
	}

	/**
	 * Follows the container log (like {@code kubectl logs -f}) and pushes it to the browser over SSE.
	 * Events: {@code lines} (JSON array of strings), {@code end} (stream closed by Kubernetes).
	 */
	public SseEmitter stream(String ns, String pod, String container, int tail, boolean timestamps) {
		podService.getContainer(podService.getPod(ns, pod), container);
		SseEmitter emitter = new SseEmitter(0L); // no timeout: lives as long as the browser keeps it open
		var c = client.pods().inNamespace(ns).withName(pod).inContainer(container);
		LogWatch watch = timestamps ? c.usingTimestamps().tailingLines(clamp(tail)).watchLog()
				: c.tailingLines(clamp(tail)).watchLog();
		AtomicBoolean closed = new AtomicBoolean(false);
		Runnable close = () -> {
			if (closed.compareAndSet(false, true)) {
				watch.close();
			}
		};
		emitter.onCompletion(close);
		emitter.onTimeout(close);
		emitter.onError(t -> close.run());

		Thread.ofVirtual().name("log-" + ns + "/" + pod + "/" + container).start(() -> {
			List<String> batch = new ArrayList<>();
			long lastFlush = System.currentTimeMillis();
			try (var reader = new BufferedReader(new InputStreamReader(watch.getOutput(), StandardCharsets.UTF_8))) {
				String line;
				while (!closed.get() && (line = reader.readLine()) != null) {
					batch.add(line);
					long now = System.currentTimeMillis();
					if (batch.size() >= BATCH_LINES || now - lastFlush >= BATCH_MILLIS || !reader.ready()) {
						send(emitter, batch);
						lastFlush = now;
					}
				}
				send(emitter, batch);
				if (!closed.get()) {
					emitter.send(SseEmitter.event().name("end").data("log stream ended"));
					emitter.complete();
				}
			} catch (IOException | RuntimeException e) {
				if (!closed.get()) {
					log.debug("Log stream {}/{}/{} ended: {}", ns, pod, container, e.toString());
					emitter.completeWithError(e);
				}
			} finally {
				close.run();
			}
		});
		return emitter;
	}

	private static void send(SseEmitter emitter, List<String> batch) throws IOException {
		if (batch.isEmpty()) return;
		emitter.send(SseEmitter.event().name("lines").data(List.copyOf(batch), MediaType.APPLICATION_JSON));
		batch.clear();
	}

	private int clamp(int tail) {
		if (tail <= 0) return 100;
		return Math.min(tail, props.maxLogLines());
	}
}
