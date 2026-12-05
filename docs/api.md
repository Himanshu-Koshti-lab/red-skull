# API

Base path `/api`. JSON unless noted. Every endpoint except the ones marked **public** needs a signed-in session
cookie. Without one it returns `401` and nothing else.

## Auth

| Method | Path | Access | Description |
|---|---|---|---|
| GET | `/api/auth/csrf` | public | `{headerName, token}`. Send the token in that header on POSTs |
| GET | `/api/auth/challenge` | public | `{publicKey, nonce, algorithm: "RSA-OAEP-256", expiresInSeconds: 60}` (base64 SPKI key) |
| POST | `/api/auth/login` | public | Form: `username`, `credential` = base64(RSA-OAEP(`nonce\npassword`)). `204` + cookie, `401 {error, message}`, or `429` + `Retry-After` when rate-limited |
| GET | `/api/auth/dev-accounts` | public, dev only | `[{username, roles, password}]`; `404` unless quick-login is on |
| POST | `/api/auth/logout` | user | `204` |
| GET | `/api/auth/me` | user | `{username, roles, admin, loginAt, ip, userAgent, previousLoginAt, previousLoginIp, failedAttemptsSincePrevious, lastFailedAt, sessionTimeoutSeconds, sessionLastAccessed, passwordChangedAt, policy: {maxFailedAttempts, lockMinutes, minPasswordLength, rateLimitAttempts, rateLimitWindowSeconds}}` |
| GET | `/api/auth/history?limit=15` | user | Your own sign-in events, newest first: `[{at, outcome, ip, userAgent}]`. Outcomes: `SUCCESS`, `BAD_PASSWORD`, `UNKNOWN_USER`, `LOCKED_OUT`, `LOCKED`, `RATE_LIMITED`, `PASSWORD_CHANGED`, `PASSWORD_CHANGE_FAILED` |
| POST | `/api/auth/password` | user | Form: `current`, `next`, each base64(RSA-OAEP(`nonce\npassword`)) with the **same** nonce from one `/challenge`. `204`; `400 {error, message}`; `401 locked` (session ended); `429` |

Login error codes: `bad_credentials`, `locked`, `rate_limited`, `plaintext_password`, `challenge_expired`, `bad_credential`, `replayed`.
Password-change error codes: `wrong_password`, `weak_password`, `locked`, `rate_limited`, `plaintext_password`, `challenge_expired`, `bad_credential`, `replayed`.

## Cluster and pods

| Method | Path | Description |
|---|---|---|
| GET | `/api/cluster` | `{context, server, version, nodes, inCluster, allowSecretReveal, allowExec}`. The flags are for the **current user** |
| GET | `/api/namespaces` | `[{name, phase, createdAt}]` |
| GET | `/api/pods?namespace=` | Pod summaries; omit `namespace` for all. Each includes `app`, `workloadKind`, `workloadName`, `status`, `readyContainers`, `totalContainers`, `restarts`, `node`, `podIp`, `createdAt`, `containers[]` |
| GET | `/api/namespaces/{ns}/pods/{pod}` | Detail: summary, service account, QoS, host IP, restart policy, labels, annotations, owners, conditions, containers (state, last state, ports, resources, command, args) |
| GET | `/api/namespaces/{ns}/pods/{pod}/events` | `[{type, reason, message, count, firstSeen, lastSeen, source}]`, newest first |

## Env

`GET /api/namespaces/{ns}/pods/{pod}/containers/{c}/env?mode=spec|runtime&reveal=true|false`

```json
{ "container": "app", "mode": "spec",
  "vars": [ { "name": "DB_PASSWORD", "value": "••••••••", "source": "secret",
              "ref": "secret/app-secret:DB_PASSWORD", "masked": true } ],
  "warnings": [] }
```

`source` is one of `literal`, `configMap`, `secret`, `field`, `resource`, `runtime`.
`reveal` is honored only for ADMINs, and `mode=runtime` only for ADMINs. Otherwise the response contains a warning.

## Logs

| Method | Path | Description |
|---|---|---|
| GET | `.../containers/{c}/logs?tail=500&previous=false&timestamps=false` | `text/plain` snapshot |
| GET | `.../containers/{c}/logs/stream?tail=500&timestamps=false` | `text/event-stream`: event `lines` (JSON array of strings, batched ≤200 lines / 150 ms), event `end` when the container stops |

`tail` is capped by `redskull.max-log-lines`.

## Errors

`{ "error": "<code>", "message": "<text>" }`: `not_found` (404), `kubernetes` (403/404/400/502 mapped from the API server).

## Health

`GET /actuator/health`, `/actuator/health/liveness`, `/actuator/health/readiness` are public.
