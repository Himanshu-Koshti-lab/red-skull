package dev.redskull.security;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.crypto.factory.PasswordEncoderFactories;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.HttpStatusEntryPoint;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.security.web.authentication.logout.HttpStatusReturningLogoutSuccessHandler;

import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.List;

@Configuration
public class SecurityConfig {

	private static final Logger log = LoggerFactory.getLogger(SecurityConfig.class);
	public static final String LOGIN_INFO = "redskull.login";

	@Bean
	SecurityFilterChain securityFilterChain(HttpSecurity http, LoginAuditService audit, LoginEncryption encryption)
			throws Exception {
		http
				// Passwords arrive RSA-encrypted; this decrypts them right before form login reads them.
				.addFilterBefore(new EncryptedLoginFilter(encryption, audit), UsernamePasswordAuthenticationFilter.class)
				.authorizeHttpRequests(a -> a
						// SSE log streams complete on an async dispatch; the original request was already authorized
						.dispatcherTypeMatchers(DispatcherType.ASYNC, DispatcherType.ERROR).permitAll()
						.requestMatchers("/", "/index.html", "/favicon.svg", "/assets/**").permitAll()
						.requestMatchers("/actuator/health/**").permitAll()
						.requestMatchers("/api/auth/csrf", "/api/auth/challenge", "/api/auth/login", "/api/auth/dev-accounts")
						.permitAll()
						.anyRequest().authenticated())
				.formLogin(f -> f
						.loginPage("/") // the React app renders the login form
						.loginProcessingUrl("/api/auth/login")
						.successHandler((req, res, auth) -> {
							String ip = clientIp(req);
							String ua = req.getHeader("User-Agent");
							// Snapshot what happened before this sign-in, then record it.
							req.getSession().setAttribute(LOGIN_INFO,
									LoginInfo.from(audit.history(auth.getName()), ip, ua));
							audit.record(auth.getName(), ip, ua, true);
							res.setStatus(HttpStatus.NO_CONTENT.value());
						})
						.failureHandler((req, res, ex) -> {
							audit.record(req.getParameter("username"), clientIp(req), req.getHeader("User-Agent"),
									false);
							res.setStatus(HttpStatus.UNAUTHORIZED.value());
							res.setContentType("application/json");
							res.getOutputStream().write(
									"{\"error\":\"bad_credentials\",\"message\":\"Invalid username or password\"}"
											.getBytes(StandardCharsets.UTF_8));
						}))
				.logout(l -> l
						.logoutUrl("/api/auth/logout")
						.logoutSuccessHandler(new HttpStatusReturningLogoutSuccessHandler(HttpStatus.NO_CONTENT)))
				// APIs answer 401 instead of redirecting to a login page.
				.exceptionHandling(e -> e.authenticationEntryPoint(new HttpStatusEntryPoint(HttpStatus.UNAUTHORIZED)))
				.sessionManagement(s -> s.sessionFixation(f -> f.changeSessionId()));
		return http.build();
	}

	@Bean
	PasswordEncoder passwordEncoder() {
		return PasswordEncoderFactories.createDelegatingPasswordEncoder();
	}

	@Bean
	DevAccounts devAccounts(AuthProperties props) {
		if (props.devQuickLogin()) {
			log.warn("*** DEV QUICK LOGIN IS ON: the login page shows every account's password. "
					+ "Development only - don't use the 'dev' profile anywhere shared. ***");
		}
		return new DevAccounts(props.devQuickLogin());
	}

	@Bean
	UserDetailsService userDetailsService(AuthProperties props, PasswordEncoder encoder, DevAccounts devAccounts) {
		List<UserDetails> users = new ArrayList<>();
		for (AuthProperties.User u : props.users()) {
			if (u.username() == null || u.username().isBlank()) continue;
			String password = u.password();
			if (password == null || password.isBlank()) {
				password = randomPassword();
				log.warn("Generated password for user '{}' ({}): {}   (set it with the env var REDSKULL_{}_PASSWORD)",
						u.username(), String.join(",", u.roles()), password, u.username().toUpperCase());
			}
			boolean preHashed = password.startsWith("{");
			if (!preHashed) devAccounts.add(u.username(), u.roles(), password);
			String encoded = preHashed ? password : encoder.encode(password);
			users.add(User.withUsername(u.username()).password(encoded)
					.roles(u.roles().stream().map(String::toUpperCase).toArray(String[]::new)).build());
		}
		if (users.isEmpty()) {
			throw new IllegalStateException("No users configured under redskull.security.users");
		}
		return new InMemoryUserDetailsManager(users);
	}

	static String clientIp(HttpServletRequest req) {
		String fwd = req.getHeader("X-Forwarded-For");
		return fwd != null && !fwd.isBlank() ? fwd.split(",")[0].trim() : req.getRemoteAddr();
	}

	private static String randomPassword() {
		String alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
		SecureRandom rnd = new SecureRandom();
		StringBuilder sb = new StringBuilder();
		for (int i = 0; i < 16; i++) sb.append(alphabet.charAt(rnd.nextInt(alphabet.length())));
		return sb.toString();
	}
}
