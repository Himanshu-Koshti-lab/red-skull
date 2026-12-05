# Development

## Prerequisites

Java 25+, Node 22+, make, and a cluster in your kubeconfig with Red Skull deployed once (see the [setup guide](../README.md)):
the local backend uses the same PGaas database, through `scripts/pgaas-db.sh` (kind Secret `red-skull-db` + a port-forward to `localhost:15432`).

## Dev loop

```bash
make backend      # terminal 1: Spring Boot on :8090, dev profile (quick-login on), PGaas database
make frontend     # terminal 2: Vite on :5173 with hot reload, proxies /api → :8090
```

Open http://localhost:5173 and sign in. Quick-login lists a seed account only while its dev password (`admin@dev`,
`viewer@dev`) still matches the database; accounts created in the cluster use the passwords chosen there.

To work on the UI against the in-cluster Red Skull instead of a local backend, point the proxy at the port-forward:
`cd frontend && API_TARGET=http://localhost:8091 npm run dev`.

## Make targets

| Target | Does |
|---|---|
| `make cluster` | `kind create cluster --name learn --config deploy/kind-cluster.yaml` |
| `make backend` / `make frontend` | Dev servers |
| `make build` | `npm ci && npm run build`, then `mvnw package` → `backend/target/red-skull-<version>.jar` with the UI inside |
| `make run` | `build`, then run the jar with the dev profile |
| `make image` | `docker build -t red-skull:dev .` |
| `make pgaas-token` | Store the PGaas app token (asked for, not echoed) in Secret `red-skull-pgaas-token` |
| `make kind-load` / `make deploy` | Load the image into kind; apply the app + pgaas-agent, wait for the database, roll out |
| `make undeploy` | Delete the in-cluster install |
| `make clean` | Remove build output |

Variables: `IMAGE` (default `red-skull:dev`), `KIND_CLUSTER` (default `learn`).

## Layout

```
backend/                         Spring Boot 4, Java 25, package dev.redskull
  api/PodController              REST + SSE endpoints
  api/ApiExceptionHandler        error → JSON
  service/PodService             pods, detail, events, kubectl-style status, app/workload detection
  service/LogService             snapshot + streaming logs (virtual thread per stream, batched SSE)
  service/EnvService             spec env resolution, runtime env via exec, secret masking
  security/SecurityConfig        filter chain, form login, logout, users, 401 entry point
  security/EncryptedLoginFilter  decrypts `credential`, checks the nonce, rejects plain passwords
  security/LoginEncryption       RSA key pair, nonces, RSA-OAEP decryption
  security/AuthController        /api/auth/csrf, challenge, me, dev-accounts
  security/LoginAuditService     in-memory login history
  security/DevAccounts           dev quick-login accounts
  config/KubernetesConfig        fabric8 KubernetesClient bean
  resources/application*.properties
frontend/                        React 19 + TypeScript + Vite
  src/App.tsx                    auth gate (login page ↔ dashboard, session expiry)
  src/api.ts                     typed API client, encrypted login, 401 handling
  src/hooks.ts                   polling hook (drops stale responses), query-string state
  src/components/                LoginPage, Dashboard, Sidebar (namespaces + session), ChangePasswordDialog,
                                 LoginDetails (temporary dev panel), PodList (grouping), PodPanel,
                                 Overview, LogViewer, EnvViewer, Events
deploy/
  red-skull.yaml                 in-cluster install + RBAC
  kind-cluster.yaml              1 control plane + 2 workers
docs/                            this documentation + screenshots
```

## How it fits together

- **One artifact**: Maven copies `frontend/dist` into the jar's `static/`, and Spring serves it at `/`.
  The SPA keeps its state in the query string, so no server-side route forwarding is needed.
- **Kubernetes access**: fabric8 `KubernetesClient` (auto-configured). Pod lists are fetched per request.
  The UI polls every 5s, and pod detail is polled while open.
- **Log streaming**: `watchLog()` → a virtual thread reads lines → `SseEmitter` sends batches. The watch is closed
  when the browser disconnects (completion, timeout or error callbacks).
- **Status text**: `PodService.displayStatus` mirrors `kubectl get pods` (deletion, pod reason, init container
  states, waiting/terminated reasons).

## Code style and checks

```bash
cd frontend && npm run lint && npm run build     # oxlint + tsc + vite
cd backend && ./mvnw -q -DskipTests package       # compile + package
```

There are no automated tests yet. They're the first item in [TODO.md](TODO.md).

## Releasing

1. Bump `<version>` in `backend/pom.xml` and `version` in `frontend/package.json`.
2. Merge to `main`, then `git tag -a vX.Y.Z -m "Red Skull X.Y.Z" && git push origin vX.Y.Z`.
3. `make build`, then `gh release create vX.Y.Z backend/target/red-skull-X.Y.Z.jar --title "Red Skull X.Y.Z" --notes-file …`.
