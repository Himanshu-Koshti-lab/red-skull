package dev.redskull.security;

import dev.redskull.security.LoginAuditService.Outcome;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.LockedException;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.DelegatingPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.authentication.logout.HttpStatusReturningLogoutSuccessHandler;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.Optional;

@Configuration
public class SecurityConfig {

	private static final Logger log = LoggerFactory.getLogger(SecurityConfig.class);
	public static final String LOGIN_INFO = "redskull.login";

	@Bean
	SecurityFilterChain securityFilterChain(HttpSecurity http, LoginAuditService audit, LoginEncryption encryption,
			LoginRateLimiter rateLimiter, UserStore users, AuthProperties props, HeimdallProperties heimdall)
			throws Exception {
		http
				// Passwords arrive RSA-encrypted; this decrypts them right before form login reads them.
				.addFilterBefore(new EncryptedLoginFilter(encryption, audit, rateLimiter),
						UsernamePasswordAuthenticationFilter.class)
				.authorizeHttpRequests(a -> a
						// SSE log streams complete on an async dispatch; the original request was already authorized
						.dispatcherTypeMatchers(DispatcherType.ASYNC, DispatcherType.ERROR).permitAll()
						.requestMatchers("/", "/index.html", "/favicon.svg", "/assets/**").permitAll()
						.requestMatchers("/actuator/health/**").permitAll()
						// Metrics for the monitoring stack's Prometheus: no data, no secrets.
						.requestMatchers("/actuator/prometheus").permitAll()
						.requestMatchers("/api/auth/csrf", "/api/auth/challenge", "/api/auth/login", "/api/auth/dev-accounts",
								"/api/auth/options")
						.permitAll()
						.anyRequest().authenticated())
				.formLogin(f -> f
						.loginPage("/") // the React app renders the login form
						.loginProcessingUrl("/api/auth/login")
						.successHandler((req, res, auth) -> {
							String ip = clientIp(req);
							String ua = req.getHeader("User-Agent");
							users.registerSuccess(auth.getName());
							// Snapshot what happened before this sign-in, then record it.
							req.getSession().setAttribute(LOGIN_INFO,
									LoginInfo.from(audit.history(auth.getName(), 50), ip, ua));
							audit.record(auth.getName(), ip, ua, Outcome.SUCCESS);
							res.setStatus(HttpStatus.NO_CONTENT.value());
						})
						.failureHandler((req, res, ex) -> {
							String username = req.getParameter("username");
							String ip = clientIp(req);
							String ua = req.getHeader("User-Agent");
							if (ex instanceof LockedException) {
								audit.record(username, ip, ua, Outcome.LOCKED);
								Instant until = users.find(username).map(UserStore.StoredUser::lockedUntil)
										.orElse(Instant.now());
								AuthErrors.write(res, 401, "locked", lockedMessage(until));
								return;
							}
							boolean known = users.find(username).isPresent();
							Optional<Instant> lockedNow = known
									? users.registerFailure(username, props.maxFailedAttempts(), props.lockMinutes())
									: Optional.empty();
							if (lockedNow.isPresent()) {
								audit.record(username, ip, ua, Outcome.LOCKED_OUT);
								log.warn("Account '{}' locked for {} min after {} failed sign-ins (last from {})", username,
										props.lockMinutes(), props.maxFailedAttempts(), ip);
								AuthErrors.write(res, 401, "locked", "Too many failed attempts. " + lockedMessage(lockedNow.get()));
								return;
							}
							audit.record(username, ip, ua, known ? Outcome.BAD_PASSWORD : Outcome.UNKNOWN_USER);
							AuthErrors.write(res, 401, "bad_credentials", "Invalid username or password");
						}))
				.logout(l -> l
						.logoutUrl("/api/auth/logout")
						.logoutSuccessHandler(new HttpStatusReturningLogoutSuccessHandler(HttpStatus.NO_CONTENT)))
				// APIs answer 401 instead of redirecting to a login page.
				.exceptionHandling(e -> e.authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)))
				.sessionManagement(s -> s.sessionFixation(f -> f.changeSessionId()));
		if (heimdall.enabled()) {
			// "Sign in with Heimdall": GET /oauth2/authorization/heimdall starts it, Heimdall comes back to
			// /login/oauth2/code/heimdall; the user lands on / signed in, or on /?signin=... when it did not work.
			http.oauth2Login(o -> o
					.loginPage("/")
					.clientRegistrationRepository(HeimdallSignIn.registrations(heimdall))
					.userInfoEndpoint(u -> u.oidcUserService(HeimdallSignIn.users(heimdall)))
					.successHandler((req, res, auth) -> {
						String ip = clientIp(req);
						String ua = req.getHeader("User-Agent");
						req.getSession().setAttribute(LOGIN_INFO,
								LoginInfo.from(audit.history(auth.getName(), 50), ip, ua));
						audit.record(auth.getName(), ip, ua, Outcome.SUCCESS);
						log.info("'{}' signed in with Heimdall", auth.getName());
						res.sendRedirect(req.getContextPath() + "/");
					})
					.failureHandler(HeimdallSignIn.failure()));
		}
		return http.build();
	}

	static String lockedMessage(Instant until) {
		long seconds = Math.max(1, Duration.between(Instant.now(), until).toSeconds());
		return "The account is locked. Try again in " + AuthErrors.human(seconds) + ".";
	}

	/** bcrypt (cost 12) for every stored password; hashes are kept as {@code {bcrypt}$2a$12$...}. */
	@Bean
	PasswordEncoder passwordEncoder() {
		return new DelegatingPasswordEncoder("bcrypt", Map.of("bcrypt", new BCryptPasswordEncoder(12)));
	}

	@Bean
	DevAccounts devAccounts(AuthProperties props) {
		if (props.devQuickLogin()) {
			log.warn("*** DEV QUICK LOGIN IS ON: the login page shows every seed account's password. "
					+ "Development only - don't use the 'dev' profile anywhere shared. ***");
		}
		return new DevAccounts(props.devQuickLogin());
	}

	static String clientIp(HttpServletRequest req) {
		String fwd = req.getHeader("X-Forwarded-For");
		return fwd != null && !fwd.isBlank() ? fwd.split(",")[0].trim() : req.getRemoteAddr();
	}
}
