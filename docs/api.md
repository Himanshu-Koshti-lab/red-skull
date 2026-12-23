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
| GET | `/api/auth/options` | public | `{heimdall}`: whether "Sign in with Heimdall" is on |
| GET | `/oauth2/authorization/heimdall` | public | Starts "Sign in with Heimdall" (redirect). It comes back to `/login/oauth2/code/heimdall`, then to `/`, or to `/?signin=not-allowed&sub=…`, `cancelled` or `failed` |
| POST | `/api/auth/logout` | user | `204` |
| GET | `/api/auth/me` | user | `{username, roles, admin, loginAt, ip, userAgent, previousLoginAt, previousLoginIp, failedAttemptsSincePrevious, lastFailedAt, sessionTimeoutSeconds, sessionLastAccessed, passwordChangedAt, policy: {maxFailedAttempts, lockMinutes, minPasswordLength, rateLimitAttempts, rateLimitWindowSeconds}, provider: "password" \| "heimdall"}` |
| GET | `/api/auth/history?limit=15` | user | Your own sign-in events, newest first: `[{at, outcome, ip, userAgent}]`. Outcomes: `SUCCESS`, `BAD_PASSWORD`, `UNKNOWN_USER`, `LOCKED_OUT`, `LOCKED`, `RATE_LIMITED`, `PASSWORD_CHANGED`, `PASSWORD_CHANGE_FAILED` |
| POST | `/api/auth/password` | user | Form: `current`, `next`, each base64(RSA-OAEP(`nonce\npassword`)) with the **same** nonce from one `/challenge`. `204`; `400 {error, message}`; `401 locked` (session ended); `429` |

Login error codes: `bad_credentials`, `locked`, `rate_limited`, `plaintext_password`, `challenge_expired`, `bad_credential`, `replayed`.
Password-change error codes: `wrong_password`, `weak_password`, `locked`, `rate_limited`, `plaintext_password`, `challenge_expired`, `bad_credential`, `replayed`.

## Cluster and pods

| Method | Path | Description |
|---|---|---|
| GET | `/api/cluster` | `{context, server, version, nodes, inCluster, allowSecretReveal, allowExec, allowActions}`. The flags are for the **current user** |
| GET | `/api/namespaces` | `[{name, phase, createdAt, group, env}]`. `group` and `env` are the namespace's labels of those names, or `null` |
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

## Actions

ADMIN-only, and only while `redskull.allow-actions` is on (otherwise `403 forbidden`). CSRF token required. Every
call, refused or failed ones included, is written to table `rs_action_event` and the server log.

| Method | Path | Description |
|---|---|---|
| GET | `/api/ports` | Port-forwards of the main apps (pod details on the map): `[{namespace, app, service, port, localPort}]`. Any signed-in user |
| GET | `/api/scaled-down` | Deployments and StatefulSets at 0 replicas, all namespaces: `[{namespace, kind, name, app, version}]`. Any signed-in user |
| GET | `/api/namespaces/{ns}/workloads/{kind}/{name}` | `{namespace, kind, name, replicas, ready, updated, available, canScale, canRestart}`. `kind`: `Deployment`, `StatefulSet`, `DaemonSet`, `ReplicaSet` |
| POST | `/api/namespaces/{ns}/workloads/{kind}/{name}/restart` | Rollout restart (stamps `kubectl.kubernetes.io/restartedAt` on the pod template). Not for ReplicaSets |
| PUT | `/api/namespaces/{ns}/workloads/{kind}/{name}/scale` | Body `{"replicas": n}`, 0–50. Not for DaemonSets |
| GET | `/api/pause-states` | Per namespace with Deployments / StatefulSets: `[{namespace, running, paused, protectedReason}]`. `protectedReason`: why it can't be paused, or null. Any signed-in user |
| POST | `/api/namespaces/{ns}/pause` | Scale every running Deployment and StatefulSet to 0, noting each count in the annotation `redskull.dev/paused-replicas`: `{namespace, changed: ["Deployment/web 2→0", ...]}`. `403` for Kubernetes' namespaces and Red Skull's own |
| POST | `/api/namespaces/{ns}/resume` | Give each paused workload its noted count back (or keep a count set meanwhile) and drop the note: `{namespace, changed}` |
| POST | `/api/namespaces/{ns}/pods/{pod}/restart` | Restart one pod: delete it so its controller replaces it. `403` for a pod without a controller or a static pod. `204` |
| DELETE | `/api/namespaces/{ns}/pods/{pod}` | Delete a pod; its controller (if any) creates a replacement. `204` |

## Errors

`{ "error": "<code>", "message": "<text>" }`: `not_found` (404), `forbidden` (403: role or switched off), `bad_request` (400), `kubernetes` (403/404/400/502 mapped from the API server).

## Health

`GET /actuator/health`, `/actuator/health/liveness`, `/actuator/health/readiness` are public.
