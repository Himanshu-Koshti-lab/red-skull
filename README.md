# Red Skull

**Red Skull** is a web console for Kubernetes. It shows your namespaces, the applications in them, their pods and containers, live logs and environment variables, behind a login.

Backend: **Spring Boot 4 (Java 25) + fabric8 Kubernetes client**. Frontend: **React 19 + Vite**. Both ship as a single jar or container image.

## Features

- **Grouped by namespace › application.** The app name comes from the `app.kubernetes.io/name`, `app`, `k8s-app` or `component` label, or else from the owning Deployment, StatefulSet, DaemonSet, CronJob or Job. Static pods are labeled as such. Every group shows healthy, pending and failing counts and restarts, and can be collapsed (remembered per browser).
- **Pods.** Status matches `kubectl get pods` (`CrashLoopBackOff`, `ImagePullBackOff`, `Init:…`, `Terminating`, …), plus ready containers, restarts, node, IP and age. The list refreshes every 5s and has filter, sort and health counters.
- **Live logs.** Follow a container's log as it's written (`kubectl logs -f` over Server-Sent Events). Options: tail size, previous instance (`--previous`), timestamps, search (highlight or filter), ERROR/WARN coloring, pause/resume, download.
- **Environment.**
  - *Declared*: `env` + `envFrom`, with ConfigMap, Secret, `fieldRef` and `resourceFieldRef` values resolved and their source shown.
  - *Runtime*: runs `env` inside the container.
  - Secret values stay masked unless an ADMIN reveals them.
- **Overview and events.** Container state, last termination (exit code, reason), resources, ports, conditions, labels, annotations, owner, and the pod's events.
- **Sign-in.** Users with roles:
  - **ADMIN** can reveal Secrets and read the runtime env (exec).
  - **VIEWER** is read-only.
- **Login details on the landing page.** Role, sign-in time, IP and browser, previous login, session timeout, and a warning about failed attempts on your account since your last login.
- **Password never sent in plain text.** It's RSA-encrypted in the browser with a single-use challenge, so DevTools, proxies and logs never see it, and a captured request can't be replayed.
- **Deep links.** `?ns=demo&pod=demo/web-xyz&tab=logs&c=app` reopens the same view.

## Quick start (development)

Prereqs: Java 25+, Node 22+, a cluster in `~/.kube/config` (Red Skull uses the current context).

```bash
make run          # builds UI + jar, starts on http://localhost:8090 with the dev profile
make demo         # optional: sample workload in namespace "demo"
```

The **dev profile** shows both accounts on the login page. **Tap one to sign in.**

| User | Password | Role |
|---|---|---|
| `admin` | `admin@dev` | ADMIN: everything, including secret reveal and runtime env |
| `viewer` | `viewer@dev` | VIEWER: read-only |

For hot reload, run `make backend` (Spring Boot, dev profile, :8090) and `make frontend` (Vite on :5173, proxies `/api`) in two terminals.

> ⚠️ **Dev quick-login is for development only.** It publishes the passwords on the login page.
> It's on only with `--spring.profiles.active=dev`. The plain jar, the Docker image and the Kubernetes
> manifest leave it **off** (`/api/auth/dev-accounts` returns 404).

## Run in production mode

```bash
REDSKULL_ADMIN_PASSWORD='…' REDSKULL_VIEWER_PASSWORD='…' java -jar red-skull-1.0.0.jar
```

If a password isn't set, a random one is generated **on every start** and printed once in the log:

```
WARN ... Generated password for user 'admin' (ADMIN): PX5c...   (set it with the env var REDSKULL_ADMIN_PASSWORD)
```

## Run inside Kubernetes (kind)

```bash
kubectl create namespace red-skull
kubectl -n red-skull create secret generic red-skull-auth \
  --from-literal=admin-password='…' --from-literal=viewer-password='…'
make deploy KIND_CLUSTER=learn          # docker build, kind load, kubectl apply, rollout
kubectl -n red-skull port-forward svc/red-skull 8091:80
open http://localhost:8091
```

`deploy/red-skull.yaml` creates a ServiceAccount with a ClusterRole that can:

- read pods, logs, events, ConfigMaps and nodes
- `get` Secrets (for secret reveal)
- `create pods/exec` (for runtime env)

For a read-only install, remove the last two rules and set `REDSKULL_ALLOW_SECRET_REVEAL=false` and
`REDSKULL_ALLOW_EXEC=false`. Run **one replica**: the login encryption key is per process.

## Configuration

| Property | Env var | Default |
|---|---|---|
| `server.port` | `PORT` | `8090` |
| `redskull.allow-secret-reveal` | `REDSKULL_ALLOW_SECRET_REVEAL` | `true` (ADMIN only) |
| `redskull.allow-exec` | `REDSKULL_ALLOW_EXEC` | `true` (ADMIN only) |
| `redskull.max-log-lines` | `REDSKULL_MAX_LOG_LINES` | `5000` |
| `redskull.security.users[n].username/password/roles` | | `admin` (ADMIN), `viewer` (VIEWER) |
| admin / viewer password | `REDSKULL_ADMIN_PASSWORD` / `REDSKULL_VIEWER_PASSWORD` | random, logged |
| `redskull.security.dev-quick-login` | `REDSKULL_SECURITY_DEV_QUICK_LOGIN` | `false` (`true` in the `dev` profile) |
| `server.servlet.session.timeout` | | `30m` |

Passwords may be pre-hashed, e.g. `{bcrypt}$2a$10$...`. Login history is kept in memory, so "previous login" resets on restart.

## How sign-in works

1. The browser calls `GET /api/auth/challenge` and gets the server's RSA public key plus a nonce. The nonce is single-use and valid for 60s.
2. It encrypts `nonce + "\n" + password` with Web Crypto (RSA-OAEP / SHA-256) and posts only the ciphertext as `credential`, with a CSRF token.
3. The server decrypts it, checks the nonce, then runs normal Spring Security form login (bcrypt). A plain `password` field is rejected.

Web Crypto works only on **HTTPS or `localhost`**. Use HTTPS for anything beyond your own machine.

## API

All `/api/**` endpoints except the auth ones marked *public* need a signed-in session (otherwise `401`).

| Method | Path | |
|---|---|---|
| GET | `/api/auth/csrf` | *public*: CSRF token for POSTs (`headerName`, `token`) |
| GET | `/api/auth/challenge` | *public*: RSA public key + single-use nonce |
| POST | `/api/auth/login` | *public*: form fields `username`, `credential` → `204` + session cookie |
| GET | `/api/auth/dev-accounts` | *public, dev profile only*: quick-login accounts (404 otherwise) |
| POST | `/api/auth/logout` | `204` |
| GET | `/api/auth/me` | current user, roles, login details |
| GET | `/api/cluster` | context, server version, node count, what this user may do |
| GET | `/api/namespaces` | |
| GET | `/api/pods?namespace=` | pod summaries incl. `app`, `workloadKind`, `workloadName` (omit `namespace` for all) |
| GET | `/api/namespaces/{ns}/pods/{pod}` | pod detail |
| GET | `/api/namespaces/{ns}/pods/{pod}/events` | |
| GET | `/api/namespaces/{ns}/pods/{pod}/containers/{c}/env?mode=spec\|runtime&reveal=` | |
| GET | `/api/namespaces/{ns}/pods/{pod}/containers/{c}/logs?tail=&previous=&timestamps=` | text snapshot |
| GET | `/api/namespaces/{ns}/pods/{pod}/containers/{c}/logs/stream?tail=&timestamps=` | SSE: `lines` (JSON array), `end` |

## Project layout

```
backend/   Spring Boot app (dev.redskull)
           api/ REST + SSE · service/ fabric8 calls · security/ login, roles, encryption, audit · dto/ · config/
frontend/  React app: App.tsx (auth gate), components/ (LoginPage, Dashboard, LoginDetails, PodList,
           PodPanel, LogViewer, EnvViewer, Overview, Events)
deploy/    red-skull.yaml (in-cluster install + RBAC), demo.yaml (sample workload)
Makefile   run · backend · frontend · build · image · deploy · demo · undeploy
```

## Make targets

| Target | |
|---|---|
| `make run` | build everything and run the jar with the dev profile |
| `make backend` / `make frontend` | dev servers with hot reload |
| `make build` | `frontend/dist` + `backend/target/red-skull-<version>.jar` |
| `make image` | `docker build -t red-skull:dev .` |
| `make deploy` | image → kind → `kubectl apply` → rollout |
| `make demo` | apply the sample workload |
| `make undeploy` | remove the in-cluster install |
