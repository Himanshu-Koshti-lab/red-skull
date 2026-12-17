package dev.redskull.security;

import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class HeimdallPropertiesTest {

	@Test
	void rolesComeFromTheSubListsAndOthersAreRefused() {
		var p = new HeimdallProperties(null, null, null, "secret", List.of(" admin-sub "), List.of("viewer-sub", "admin-sub"));
		assertTrue(p.enabled());
		assertEquals(Optional.of(Roles.ADMIN), p.roleFor("admin-sub")); // admin wins over viewer
		assertEquals(Optional.of(Roles.VIEWER), p.roleFor("viewer-sub"));
		assertEquals(Optional.empty(), p.roleFor("someone-else"));
		assertEquals(Optional.empty(), p.roleFor(null));
	}

	@Test
	void defaultsAndBackChannel() {
		var off = new HeimdallProperties(" http://heimdall:8196/ ", "", null, "", null, null);
		assertFalse(off.enabled());
		assertEquals("http://heimdall:8196", off.issuer());
		assertEquals("http://heimdall:8196", off.url());
		assertEquals("red-skull", off.clientId());
		var split = new HeimdallProperties("http://localhost:8196", "http://heimdall.infra-dev:8096/", "rs", "s", null, null);
		assertEquals("http://heimdall.infra-dev:8096", split.url());
		assertEquals("rs", split.clientId());
	}
}
