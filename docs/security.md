# Security

Who may do what, how passwords travel and are stored, and what to check before production. The settings named here
are in [configuration.md](configuration.md).

## Users and roles

| Role | Can |
|---|---|
| `VIEWER` | See namespaces, pods, logs, events, declared env with Secret values masked |
| `ADMIN` | Everything a VIEWER can, plus **reveal Secret values** and **runtime env** (exec `env` in containers) |

Roles are checked **on the server**: `/api/cluster` tells the UI what the user may do, and the env endpoints refuse
(with a warning) when a VIEWER asks to reveal secrets or exec. The server-wide switches `redskull.allow-secret-reveal`
and `redskull.allow-exec` can turn both features off for everyone.

Users live in **PostgreSQL** (table `rs_user`, database `red-skull-dev-host-request-db` from PGaas). Only
**bcrypt** hashes are stored (cost 12, `{bcrypt}$2a$12$…`); a password in readable form exists only inside the
server process for the moment it is checked.

The users in configuration (`redskull.security.users`, passwords from `REDSKULL_ADMIN_PASSWORD` /
`REDSKULL_VIEWER_PASSWORD`) are **seeds**: each is created the first time Red Skull starts with it. From then on
the database is the source of truth and the env vars are ignored for that user. See [configuration.md](configuration.md).

## Password change

Profile menu (your avatar, top right) → **Settings** → **Change password**. Like sign-in, nothing readable leaves the browser:

```
Browser                                              Red Skull
   │ GET /api/auth/challenge ──────────────────────────▶ │  public key + nonce (single use, 60 s)
   │ current' = encrypt(nonce + "\n" + current)          │
   │ next'    = encrypt(nonce + "\n" + new)              │
   │ POST /api/auth/password  current', next' ─────────▶ │  decrypt both → same nonce? → bcrypt check of current
   │ ◀──────────────────────────────────────────── 204   │  policy → store bcrypt(new) → session id rotated
```

- A **wrong current password counts towards the lockout**, the same as a failed sign-in.
- Policy: at least 12 characters (passphrases welcome), at most 140 bytes (what RSA-OAEP can carry next to the nonce),
  not the current password, not containing the username, at least 4 different characters.
- Plain `password` / `newPassword` fields are rejected (`400 plaintext_password`).
- Inputs are read only at submit and wiped right away; passwords are never kept in React state.

## Lockout and rate limiting

| Guard | Default ([change it](configuration.md#settings)) |
|---|---|
| **Lockout** per account | 5 wrong passwords in a row lock the account for 15 min |
| **Rate limit** per client address | 10 sign-in / password-change attempts per 5 min, then `429` + `Retry-After` |

- The lock is checked **before** the password, so guessing is useless while it lasts. The count resets on a
  successful sign-in, and when a lock starts (the next lock needs another 5 failures).
- The rate limit keys on the TCP peer address, not `X-Forwarded-For` (a client could fake that). Behind a
  `kubectl port-forward` every client is `127.0.0.1`, so they share one budget.
- The lockout message tells the user the account exists and is locked. That is a deliberate trade-off for an
  internal tool: clear feedback beats hiding which usernames exist.
- An ADMIN can't unlock accounts yet; the lock simply expires. (Planned with user management.)

## How the login works

```
Browser                                              Red Skull
   │ GET /api/auth/csrf ───────────────────────────────▶ │  CSRF token (session-bound)
   │ GET /api/auth/challenge ──────────────────────────▶ │  RSA-2048 public key + nonce (single use, 60 s)
   │ encrypt(nonce + "\n" + password)                    │
   │   Web Crypto RSA-OAEP / SHA-256                     │
   │ POST /api/auth/login  username, credential ───────▶ │  decrypt → check nonce → bcrypt check
   │ ◀────────────────────────────── 204 + session cookie│  (session id rotated, login recorded)
```

- **The password never travels in readable form.** DevTools, proxies and access logs only see the `credential`
  ciphertext. Base64 is used only to put the ciphertext in a form field.
- **No replay**: the nonce is removed from the session on first use and expires after 60s, so a captured request is useless.
- **Plain `password` fields are rejected** (`400 plaintext_password`).
- The password isn't kept in React state, and the field is cleared at submit, so React DevTools doesn't show it either.
- The RSA key pair is generated at startup and kept only in memory. **Run a single replica** ([roadmap](roadmap.md#8-scale--operations-)).
- Web Crypto only works in a **secure context**: HTTPS, or `localhost`.

What this doesn't protect against: someone with DevTools on the *same* machine can still pause the page's scripts
before encryption, which is true of any web login. Transport security between machines comes from **HTTPS**, so
put Red Skull behind TLS when it's reachable over a network.

## Sessions

- Server-side HTTP session with an `HttpOnly`, `SameSite=Lax` cookie named `REDSKULL_SESSION` (not `JSESSIONID`: cookies are
  per host, not per port, so apps on `localhost:<port>` would replace each other's session). Idle timeout is 30 min.
- The session id changes at login (session-fixation protection).
- Unauthenticated API calls get `401`, which sends the UI back to the login page.
- **CSRF** protection is on for every POST (login, logout, password change). The token comes from `/api/auth/csrf`.
- Sessions are in memory: a restart signs everyone out. Changing your password does not end your *other* sessions yet.

## Login details and audit

Every sign-in, failed attempt, lockout, refused attempt and password change is stored in PostgreSQL (table
`rs_login_event`: time, outcome, IP, user agent), so it **survives restarts**. Attempts on unknown usernames are
recorded too. At sign-in, the session stores:

- this login's time, IP and browser
- the previous successful login
- the number of failed attempts since that previous login

`/api/auth/me` returns these, and `/api/auth/history` the signed-in user's own recent events. The profile menu
shows the short version; Settings → **Sign-in details** shows everything plus recent activity.

## Dev quick-login

With `redskull.security.dev-quick-login=true` (`REDSKULL_SECURITY_DEV_QUICK_LOGIN=true`) the login page lists every
account **with its password**, so you can sign in with one tap. A tap still goes through the encrypted login.

- **Off everywhere.** Nothing turns it on: not the jar, the image, `deploy/base/`, the `dev` profile or the kind dev
  overlay (which runs the `dev` profile). `/api/auth/dev-accounts` returns `404` unless you set it yourself.
- A startup warning is logged when it's on.
- Only seed passwords from configuration that **still match** the stored hash are listed. Pre-hashed `{bcrypt}` seeds
  can't be, and a user disappears from the list once they change their password.

**Never run the `dev` profile on a shared or reachable server.**

## Kubernetes permissions

Red Skull acts with *its own* Kubernetes identity, not the signed-in user's. Anyone who can sign in as ADMIN can
read every Secret that identity can read, and exec `env` in every pod it can exec into.
Keep the ClusterRole as small as you need (see [deployment.md](deployment.md#rbac)).

## Production checklist

- [ ] Strong seed passwords via a Kubernetes Secret, or pre-hashed `{bcrypt}` values; then change them in the UI
- [ ] Database from PGaas (`red-skull-db`), only reachable from the cluster
- [ ] Not the `dev` profile
- [ ] HTTPS in front (Ingress with TLS, or a TLS-terminating proxy)
- [ ] Minimal RBAC; drop `secrets` / `pods/exec` if ADMIN features aren't needed, and set the matching `allow-*` flags to `false`
- [ ] One replica (in-memory RSA key, sessions and rate-limit counters)
