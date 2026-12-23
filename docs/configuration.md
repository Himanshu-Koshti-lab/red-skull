# Configuration

Every setting Red Skull reads, plus users, profiles and the Kubernetes connection. This is the **only** list of
settings; the other pages link here.

Red Skull is configured with Spring Boot properties. Every property can also be set as an environment variable:
upper-case it and replace `.` and `-` with `_` (`redskull.allow-exec` → `REDSKULL_ALLOW_EXEC`). It can also be
passed as an argument (`--redskull.allow-exec=false`).

## Settings

| Property | Env var | Default | Description |
|---|---|---|---|
| `server.port` | `PORT` | `8090` | HTTP port |
| `redskull.allow-secret-reveal` | `REDSKULL_ALLOW_SECRET_REVEAL` | `true` | Allow ADMINs to decode Secret values |
| `redskull.allow-exec` | `REDSKULL_ALLOW_EXEC` | `true` | Allow ADMINs to run `env` in containers (runtime env) |
| `redskull.allow-actions` | `REDSKULL_ALLOW_ACTIONS` | `true` | Allow ADMINs to restart workloads, scale and delete pods (audited in `rs_action_event`) |
| `redskull.max-log-lines` | `REDSKULL_MAX_LOG_LINES` | `5000` | Largest `tail` a client may request |
| `redskull.default-namespaces` | `REDSKULL_DEFAULT_NAMESPACES` | `infra-dev,product-dev` | Namespaces selected when the URL names none (those that exist). Empty = all namespaces |
| `redskull.local-ports` | `REDSKULL_LOCAL_PORTS` | empty | List Port column: the main apps and their local ports, `namespace/service=port`, comma-separated (the dev overlay lists every repo's `LOCAL_PORT`). Only these and Services with the `redskull.dev/local-port` annotation (which wins) are listed |
| `spring.datasource.url` | `SPRING_DATASOURCE_URL` | from PGaas | JDBC URL of Red Skull's database. In Kubernetes it comes from the Secret `red-skull-db` (pgaas-agent); locally from `scripts/pgaas-db.sh` |
| `spring.datasource.username` / `.password` | `SPRING_DATASOURCE_USERNAME` / `_PASSWORD` | from PGaas | Its login |
| `redskull.security.users[n].username` | | `admin`, `viewer` | Seed user: created on the first start that sees it |
| `redskull.security.users[n].password` | `REDSKULL_ADMIN_PASSWORD` / `REDSKULL_VIEWER_PASSWORD` | random | Seed password: plain text (stored as bcrypt) or pre-hashed `{bcrypt}$2a$...`. **Ignored once the user exists** |
| `redskull.security.users[n].roles` | | `ADMIN`, `VIEWER` | Role of the seed user (the first one listed) |
| `redskull.security.max-failed-attempts` | `REDSKULL_MAX_FAILED_ATTEMPTS` | `5` | Wrong passwords in a row before the account locks |
| `redskull.security.lock-minutes` | `REDSKULL_LOCK_MINUTES` | `15` | How long a lock lasts |
| `redskull.security.rate-limit-attempts` | `REDSKULL_RATE_LIMIT_ATTEMPTS` | `10` | Sign-in / password-change attempts per client address per window |
| `redskull.security.rate-limit-window-seconds` | `REDSKULL_RATE_LIMIT_WINDOW_SECONDS` | `300` | The window |
| `redskull.security.min-password-length` | | `12` | Shortest new password allowed |
| `redskull.security.dev-quick-login` | `REDSKULL_SECURITY_DEV_QUICK_LOGIN` | `false` | Show seed accounts and passwords on the login page. **Development only** |
| `redskull.heimdall.client-secret` | `REDSKULL_HEIMDALL_CLIENT_SECRET` | empty | Red Skull's client secret at Heimdall. Set = "Sign in with Heimdall" on (see [sign-in.md](sign-in.md#sign-in-with-heimdall)); empty = password logins only. In kind from the optional Secret `red-skull-heimdall` (`make heimdall-secret`) |
| `redskull.heimdall.client-id` | `REDSKULL_HEIMDALL_CLIENT_ID` | `red-skull` | Red Skull's client id at Heimdall |
| `redskull.heimdall.issuer` | `HEIMDALL_ISSUER` | `http://localhost:8196` | Heimdall's address as browsers see it, and the `iss` of its tokens |
| `redskull.heimdall.url` | `HEIMDALL_URL` | the issuer | Where Red Skull itself reaches Heimdall for tokens and keys (kind: `http://heimdall.infra-dev.svc.cluster.local:8096`) |
| `redskull.heimdall.admins` | `REDSKULL_HEIMDALL_ADMINS` | empty | Heimdall account ids (`sub`), comma-separated, that sign in as `ADMIN` |
| `redskull.heimdall.viewers` | `REDSKULL_HEIMDALL_VIEWERS` | empty | Heimdall account ids that sign in as `VIEWER`. Accounts on neither list are refused |
| `server.servlet.session.timeout` | `SERVER_SERVLET_SESSION_TIMEOUT` | `30m` | Idle session timeout |
| `spring.mvc.async.request-timeout` | | `-1` | Keeps SSE log streams open indefinitely |
| `management.endpoints.web.exposure.include` | | `health,info` | Actuator endpoints (`/actuator/health` is public) |

## Users and the database

Users, bcrypt hashes, lockouts and sign-in history are stored in PostgreSQL. Flyway creates the tables
(`backend/src/main/resources/db/migration`) on start: `rs_user` and `rs_login_event`.

The configured users are **seeds**. On every start, each one that is not in the database yet is created with a
bcrypt hash of its configured password. A user who already exists keeps the password stored in the database,
whatever the env var says; users change it themselves (profile menu → *Settings* → *Change password*).

If a seed password is empty, a random 16-character one is generated when the user is created and logged once:

```
WARN ... Created user 'admin' (ADMIN) with generated password: PX5c...   (shown once; set REDSKULL_ADMIN_PASSWORD before the first start to choose it)
```

### Adding users

Add another seed and restart:

```properties
redskull.security.users[2].username=alice
redskull.security.users[2].password={bcrypt}$2a$12$7EqJtq98hPqEX7fNZaFWoO...
redskull.security.users[2].roles=VIEWER
```

Generate a bcrypt hash with `htpasswd -bnBC 12 "" 'the-password' | tr -d ':\n'` (from `apache2-utils` / `apache`),
then prefix it with `{bcrypt}`. A user management screen is planned ([roadmap](roadmap.md)).

> A list defined in a profile **replaces** the whole list from `application.properties`. If you override users in
> another profile, declare all of them (see `application-dev.properties`).

### Forgot the admin password?

Reset it in the database with a new bcrypt hash (and clear any lock), logged in as Red Skull's own database login
(from the Secret `red-skull-db`):

```bash
source scripts/pgaas-db.sh   # exports SPRING_DATASOURCE_* and port-forwards PGaas PostgreSQL to localhost:15432
PGPASSWORD="$SPRING_DATASOURCE_PASSWORD" psql -h localhost -p 15432 -U "$SPRING_DATASOURCE_USERNAME" \
  -d red-skull-dev-host-request-db -c \
  "UPDATE rs_user SET password_hash='{bcrypt}<hash>', failed_attempts=0, locked_until=NULL WHERE username='admin'"
```

## Profiles

| Profile | Activated by | What it changes |
|---|---|---|
| *(default)* | `java -jar red-skull-1.16.2.jar` | Random or env-provided seed passwords, quick-login off |
| `dev` | `--spring.profiles.active=dev`, `make run`, `make backend`, the kind dev overlay | Seed passwords `admin@dev` / `viewer@dev` (only for users not yet in the database). Quick-login stays off |

## Kubernetes connection

Red Skull uses the fabric8 client's auto-configuration:

1. **In a pod**: the mounted service-account token and `KUBERNETES_SERVICE_HOST`.
2. **Otherwise**: `$KUBECONFIG` or `~/.kube/config`, **current context**. Switch with `kubectl config use-context <name>` and restart.

What Red Skull can see and do is limited by that identity's RBAC (see [deployment.md](deployment.md#rbac)).
