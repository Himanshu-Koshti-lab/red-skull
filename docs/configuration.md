# Configuration

Red Skull is configured with Spring Boot properties. Every property can also be set as an environment variable:
upper-case it and replace `.` and `-` with `_` (`redskull.allow-exec` → `REDSKULL_ALLOW_EXEC`). It can also be
passed as an argument (`--redskull.allow-exec=false`).

## Settings

| Property | Env var | Default | Description |
|---|---|---|---|
| `server.port` | `PORT` | `8090` | HTTP port |
| `redskull.allow-secret-reveal` | `REDSKULL_ALLOW_SECRET_REVEAL` | `true` | Allow ADMINs to decode Secret values |
| `redskull.allow-exec` | `REDSKULL_ALLOW_EXEC` | `true` | Allow ADMINs to run `env` in containers (runtime env) |
| `redskull.max-log-lines` | `REDSKULL_MAX_LOG_LINES` | `5000` | Largest `tail` a client may request |
| `redskull.security.users[n].username` | | `admin`, `viewer` | Login name |
| `redskull.security.users[n].password` | `REDSKULL_ADMIN_PASSWORD` / `REDSKULL_VIEWER_PASSWORD` | random | Plain text (hashed at startup) or pre-hashed `{bcrypt}$2a$...` |
| `redskull.security.users[n].roles` | | `ADMIN`, `VIEWER` | Comma-separated roles |
| `redskull.security.dev-quick-login` | `REDSKULL_SECURITY_DEV_QUICK_LOGIN` | `false` | Show accounts and passwords on the login page. **Development only** |
| `server.servlet.session.timeout` | `SERVER_SERVLET_SESSION_TIMEOUT` | `30m` | Idle session timeout |
| `spring.mvc.async.request-timeout` | | `-1` | Keeps SSE log streams open indefinitely |
| `management.endpoints.web.exposure.include` | | `health,info` | Actuator endpoints (`/actuator/health` is public) |

If a password is empty, a random 16-character one is generated **at every start** and logged once:

```
WARN ... Generated password for user 'admin' (ADMIN): PX5c...   (set it with the env var REDSKULL_ADMIN_PASSWORD)
```

### Adding users

```properties
redskull.security.users[2].username=alice
redskull.security.users[2].password={bcrypt}$2a$10$7EqJtq98hPqEX7fNZaFWoO...
redskull.security.users[2].roles=VIEWER
```

Generate a bcrypt hash with `htpasswd -bnBC 10 "" 'the-password' | tr -d ':\n'` (from `apache2-utils` / `apache`),
then prefix it with `{bcrypt}`.

> A list defined in a profile **replaces** the whole list from `application.properties`. If you override users in
> another profile, declare all of them (see `application-dev.properties`).

## Profiles

| Profile | Activated by | What it changes |
|---|---|---|
| *(default)* | `java -jar red-skull-1.1.0.jar` | Random or env-provided passwords, quick-login off |
| `dev` | `--spring.profiles.active=dev`, `make run`, `make backend` | Fixed passwords `admin@dev` / `viewer@dev`, **quick-login on** |

## Kubernetes connection

Red Skull uses the fabric8 client's auto-configuration:

1. **In a pod**: the mounted service-account token and `KUBERNETES_SERVICE_HOST`.
2. **Otherwise**: `$KUBECONFIG` or `~/.kube/config`, **current context**. Switch with `kubectl config use-context <name>` and restart.

What Red Skull can see and do is limited by that identity's RBAC (see [deployment.md](deployment.md#rbac)).
