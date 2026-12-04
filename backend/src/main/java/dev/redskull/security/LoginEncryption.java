package dev.redskull.security;

import org.springframework.stereotype.Component;

import javax.crypto.Cipher;
import javax.crypto.spec.OAEPParameterSpec;
import javax.crypto.spec.PSource;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.SecureRandom;
import java.security.spec.MGF1ParameterSpec;
import java.util.Base64;
import java.util.HexFormat;

/**
 * Lets the browser send the password encrypted instead of as plain form data.
 * <p>
 * An RSA key pair is generated at startup and kept only in memory. The browser encrypts
 * {@code nonce + "\n" + password} with the public key (Web Crypto RSA-OAEP, SHA-256), and only this
 * server can decrypt it. The nonce is single-use, which stops a captured request from being replayed.
 */
@Component
public class LoginEncryption {

	private static final OAEPParameterSpec OAEP = new OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA256,
			PSource.PSpecified.DEFAULT);

	private final KeyPair keyPair;
	private final String publicKeySpki;
	private final SecureRandom random = new SecureRandom();

	public LoginEncryption() throws GeneralSecurityException {
		KeyPairGenerator gen = KeyPairGenerator.getInstance("RSA");
		gen.initialize(2048);
		this.keyPair = gen.generateKeyPair();
		this.publicKeySpki = Base64.getEncoder().encodeToString(keyPair.getPublic().getEncoded());
	}

	/** Base64 SPKI, importable with {@code crypto.subtle.importKey('spki', ...)}. */
	public String publicKey() {
		return publicKeySpki;
	}

	public String newNonce() {
		byte[] b = new byte[24];
		random.nextBytes(b);
		return HexFormat.of().formatHex(b);
	}

	public record Decrypted(String nonce, String password) {
	}

	/** @throws IllegalArgumentException when the payload is malformed or was not encrypted with our key */
	public Decrypted decrypt(String base64Ciphertext) {
		try {
			Cipher cipher = Cipher.getInstance("RSA/ECB/OAEPPadding");
			cipher.init(Cipher.DECRYPT_MODE, keyPair.getPrivate(), OAEP);
			String plain = new String(cipher.doFinal(Base64.getDecoder().decode(base64Ciphertext)),
					StandardCharsets.UTF_8);
			int nl = plain.indexOf('\n');
			if (nl <= 0) throw new IllegalArgumentException("malformed credential");
			return new Decrypted(plain.substring(0, nl), plain.substring(nl + 1));
		} catch (GeneralSecurityException | IllegalArgumentException e) {
			throw new IllegalArgumentException("Cannot decrypt credential", e);
		}
	}
}
