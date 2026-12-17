package dev.redskull.security;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserRequest;
import org.springframework.security.oauth2.client.oidc.userinfo.OidcUserService;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;
import org.springframework.security.oauth2.client.userinfo.OAuth2UserService;
import org.springframework.security.oauth2.core.AuthorizationGrantType;
import org.springframework.security.oauth2.core.ClientAuthenticationMethod;
import org.springframework.security.oauth2.core.OAuth2AuthenticationException;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.web.authentication.AuthenticationFailureHandler;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;
import java.util.Set;

/**
 * The OpenID Connect side of "Sign in with Heimdall": Red Skull is a confidential client (secret + PKCE) and uses
 * Spring Security's oauth2Login for the protocol (state, nonce, code exchange, ID token signature and issuer).
 * <p>
 * The client registration is built here instead of from discovery, because browsers and Red Skull reach Heimdall at
 * different addresses in kind (see {@link HeimdallProperties}), and so Red Skull starts even when Heimdall is down.
 * The paths are Spring Authorization Server's defaults, which Heimdall uses.
 */
public final class HeimdallSignIn {

	public static final String REGISTRATION_ID = "heimdall";
	/** Where the login page's "Sign in with Heimdall" button points. */
	public static final String START_PATH = "/oauth2/authorization/" + REGISTRATION_ID;
	/** The redirect URI to register at Heimdall: {base URL}/login/oauth2/code/heimdall. */
	public static final String CALLBACK_PATHS = "/login/oauth2/code/*";
	/** Marks a Heimdall sign-in among the authorities (no ROLE_ prefix, so it never grants anything). */
	public static final String PROVIDER_AUTHORITY = "PROVIDER_HEIMDALL";

	private static final Logger log = LoggerFactory.getLogger(HeimdallSignIn.class);

	private HeimdallSignIn() {
	}

	public static ClientRegistrationRepository registrations(HeimdallProperties p) {
		ClientRegistration heimdall = ClientRegistration.withRegistrationId(REGISTRATION_ID)
				.clientName("Heimdall")
				.clientId(p.clientId())
				.clientSecret(p.clientSecret())
				.clientAuthenticationMethod(ClientAuthenticationMethod.CLIENT_SECRET_BASIC)
				.authorizationGrantType(AuthorizationGrantType.AUTHORIZATION_CODE)
				.clientSettings(ClientRegistration.ClientSettings.builder().requireProofKey(true).build())
				.redirectUri("{baseUrl}/login/oauth2/code/{registrationId}")
				.scope("openid", "profile", "email")
				.issuerUri(p.issuer())
				.authorizationUri(p.issuer() + "/oauth2/authorize")
				.tokenUri(p.url() + "/oauth2/token")
				.jwkSetUri(p.url() + "/oauth2/jwks")
				// No user-info URI: the ID token already carries name and email, so there is no second call.
				.userNameAttributeName("sub")
				.build();
		return new InMemoryClientRegistrationRepository(heimdall);
	}

	/**
	 * Lets a Heimdall account in only when its {@code sub} is on the admin or viewer list, with that role. The name
	 * Red Skull shows (and audits under) is the email, else the Heimdall username, else the id.
	 */
	public static OAuth2UserService<OidcUserRequest, OidcUser> users(HeimdallProperties p) {
		OidcUserService oidc = new OidcUserService();
		return request -> {
			OidcUser user = oidc.loadUser(request);
			String sub = user.getSubject();
			String role = p.roleFor(sub).orElseThrow(() -> {
				log.warn("Heimdall account {} ({}) signed in but is not on the admin or viewer list", sub,
						user.getEmail());
				return new OAuth2AuthenticationException(new OAuth2Error("not_allowed", sub, null));
			});
			Set<GrantedAuthority> authorities = new LinkedHashSet<>(user.getAuthorities());
			authorities.add(new SimpleGrantedAuthority("ROLE_" + role));
			authorities.add(new SimpleGrantedAuthority(PROVIDER_AUTHORITY));
			String name = user.getEmail() != null ? "email"
					: user.getPreferredUsername() != null ? "preferred_username" : "sub";
			return new DefaultOidcUser(authorities, user.getIdToken(), user.getUserInfo(), name);
		};
	}

	/**
	 * Back to the login page with {@code ?signin=}: {@code not-allowed} (plus the {@code sub} to hand to an admin),
	 * {@code cancelled} (refused at Heimdall) or {@code failed}.
	 */
	public static AuthenticationFailureHandler failure() {
		return (req, res, ex) -> {
			String target = "/?signin=failed";
			if (ex instanceof OAuth2AuthenticationException o) {
				String code = o.getError().getErrorCode();
				if ("not_allowed".equals(code)) {
					target = "/?signin=not-allowed&sub="
							+ URLEncoder.encode(o.getError().getDescription(), StandardCharsets.UTF_8);
				}
				else if ("access_denied".equals(code)) {
					target = "/?signin=cancelled";
				}
				else {
					log.warn("Heimdall sign-in failed: {}", ex.getMessage());
				}
			}
			res.sendRedirect(req.getContextPath() + target);
		};
	}

	public static boolean isHeimdall(org.springframework.security.core.Authentication auth) {
		return auth != null && auth.getAuthorities().stream().anyMatch(a -> PROVIDER_AUTHORITY.equals(a.getAuthority()));
	}
}
