package dev.redskull.service;

import io.fabric8.kubernetes.api.model.ContainerStatus;
import io.fabric8.kubernetes.api.model.ContainerStatusBuilder;
import io.fabric8.kubernetes.api.model.Pod;
import io.fabric8.kubernetes.api.model.PodBuilder;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Native sidecars (init containers with restartPolicy: Always) count as running containers, as in kubectl. */
class PodServiceSidecarTest {

	private static ContainerStatus running(String name, boolean ready, boolean started) {
		return new ContainerStatusBuilder().withName(name).withReady(ready).withStarted(started).withRestartCount(0)
				.withNewState().withNewRunning().withStartedAt("2026-12-12T17:28:53Z").endRunning().endState().build();
	}

	private static ContainerStatus waiting(String name, String reason) {
		return new ContainerStatusBuilder().withName(name).withReady(false).withStarted(false).withRestartCount(0)
				.withNewState().withNewWaiting().withReason(reason).endWaiting().endState().build();
	}

	private static ContainerStatus completed(String name) {
		return new ContainerStatusBuilder().withName(name).withReady(false).withRestartCount(0)
				.withNewState().withNewTerminated().withExitCode(0).withReason("Completed").endTerminated().endState()
				.build();
	}

	/** falcon + its pgaas-agent sidecar, plus an optional one-shot init container "migrate". */
	private static Pod pod(ContainerStatus agent, ContainerStatus app, ContainerStatus migrate) {
		var spec = new PodBuilder().withNewMetadata().withName("falcon-1").withNamespace("product-dev").endMetadata()
				.withNewSpec()
				.addNewInitContainer().withName("pgaas-agent").withImage("pgaas-agent:0.11.0").withRestartPolicy("Always")
				.endInitContainer();
		if (migrate != null) spec = spec.addNewInitContainer().withName("migrate").withImage("falcon:0.1.0").endInitContainer();
		var initStatuses = migrate == null ? List.of(agent) : List.of(agent, migrate);
		return spec.addNewContainer().withName("falcon").withImage("falcon:0.1.0").endContainer().endSpec()
				.withNewStatus().withPhase("Running").withInitContainerStatuses(initStatuses)
				.withContainerStatuses(app).endStatus().build();
	}

	@Test
	void aStartedSidecarDoesNotHoldThePodInInit() {
		var summary = PodService.summarize(pod(running("pgaas-agent", true, true), running("falcon", true, true), null));
		assertEquals("Running", summary.status());
		assertEquals(2, summary.readyContainers());
		assertEquals(2, summary.totalContainers());
	}

	@Test
	void theSidecarIsMarkedAsSuchNotAsAnInitContainer() {
		var summary = PodService.summarize(pod(running("pgaas-agent", true, true), running("falcon", true, true),
				completed("migrate")));
		var agent = summary.containers().stream().filter(c -> c.name().equals("pgaas-agent")).findFirst().orElseThrow();
		var migrate = summary.containers().stream().filter(c -> c.name().equals("migrate")).findFirst().orElseThrow();
		assertTrue(agent.sidecar());
		assertFalse(agent.init());
		assertTrue(migrate.init());
		assertFalse(migrate.sidecar());
		// The finished one-shot init container counts in neither column, like kubectl.
		assertEquals(2, summary.totalContainers());
		assertEquals("Running", summary.status());
	}

	@Test
	void aSidecarThatHasNotStartedStillShowsAsInit() {
		var summary = PodService.summarize(pod(waiting("pgaas-agent", "ImagePullBackOff"), waiting("falcon", "PodInitializing"), null));
		assertEquals("Init:ImagePullBackOff", summary.status());
		assertEquals(0, summary.readyContainers());
	}

	@Test
	void aSidecarThatIsReadyButTheAppIsNotShowsOneOfTwo() {
		var summary = PodService.summarize(pod(running("pgaas-agent", true, true), waiting("falcon", "CreateContainerConfigError"), null));
		assertEquals("CreateContainerConfigError", summary.status());
		assertEquals(1, summary.readyContainers());
		assertEquals(2, summary.totalContainers());
	}
}
