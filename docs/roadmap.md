# Roadmap

Red Skull is a **read-mostly** console: you can look at everything, but you can't change anything.
The next releases make it a real **manager**: deployments, env, config and the cluster around them.

Legend: 🔴 next up · 🟡 planned · ⚪ later. Every write action must be ADMIN-only, ask for confirmation, and be written to the audit log.

---

## 0. Foundations (needed before write features) 🔴

- [ ] **Automated tests**: unit tests for `PodService` (status, app/workload detection) and `EnvService` (resolution, masking, prefixes); API tests with the fabric8 mock server; security tests (401s, CSRF, role checks, encrypted login, replay)
- [ ] **End-to-end tests** with Playwright: login (typed and quick-login), grouping, logs, env
- [ ] **CI** (GitHub Actions): build, lint and test on every PR; on tag, build the jar + multi-arch image, push to GHCR, attach to the release
- [x] **Persistent audit log** of write actions (table `rs_action_event` + server log) · [ ] before/after, and a UI page
- [ ] **Finer permissions**: an `OPERATOR` role (restart/scale, no secrets) and per-namespace access (user × namespace × role)
- [x] **Confirmation dialogs** for every write action (typed name for unrecoverable ones) · [ ] undo hint

## 1. Deployment management 🔴

- [ ] **Workloads view**: Deployments, StatefulSets, DaemonSets, ReplicaSets with desired/ready/updated/available, image(s), strategy, age
- [x] **Scale** replicas (± buttons and exact value) · [ ] show HPA min/max when one controls the workload
- [x] **Rollout restart** (`kubectl rollout restart`) · [ ] live rollout progress
- [ ] **Rollout status & history**: revisions, change-cause, which image each revision used
- [ ] **Rollback / undo** to any revision, with a diff against the current one
- [ ] **Pause / resume** rollouts
- [ ] **Update image** (`kubectl set image`) with tag suggestions, and watch the rollout
- [x] **Restart one pod** / **delete pod** (the controller recreates it) · [ ] **evict** pod
- [ ] Rollout events and failed-rollout detection (ProgressDeadlineExceeded, unavailable replicas)
- [ ] **Jobs & CronJobs**: list runs, success/failure, *trigger now*, suspend/resume a CronJob, logs of a run
- [ ] **StatefulSet** specifics: ordinal pods, PVCs per replica, partitioned rollouts

## 2. Env & configuration management 🔴

- [ ] **Edit env vars** of a Deployment's containers (add / change / remove; literal, ConfigMap key, Secret key, fieldRef), preview the change, apply, and watch the rollout
- [ ] **Manage `envFrom`** (attach/detach ConfigMaps and Secrets, prefix)
- [ ] **ConfigMaps**: list per namespace, view, create, edit (key/value and raw YAML editors), delete. Show the workloads that use each ConfigMap and offer *restart dependents* after a change
- [ ] **Secrets**: list (types, keys, never values by default), create (Opaque, docker-registry, TLS), rotate a key, delete. Base64 handled for you; reveal per key, logged
- [ ] **Diff before apply** for every config change (current vs new, side by side)
- [ ] **Compare env** across pods of one app, across namespaces (e.g. `dev` vs `prod`), or declared vs runtime, highlighting differences
- [ ] **Find usages**: *which pods use key X of ConfigMap Y / Secret Z?*
- [ ] **Export / import**: `.env` ↔ ConfigMap/Secret; download a workload's effective env
- [ ] **Validation**: warn on missing ConfigMap/Secret refs and keys, and duplicate env names

## 3. Resources & YAML 🟡

- [ ] **YAML view** for any object (pod, workload, ConfigMap, Service…) with copy/download
- [ ] **Edit YAML** with server-side **dry-run**, a diff, then apply
- [ ] **Apply manifest**: paste or upload YAML, dry-run, apply
- [ ] **Describe** view (`kubectl describe`-style summary)
- [ ] **Labels & annotations** editor
- [ ] **Resources** editor (requests/limits) with suggestions from observed usage

## 4. Networking & storage 🟡

- [ ] **Services** (type, ports, selector, matching pods/endpoints) and **Ingresses** (hosts, paths, TLS)
- [ ] **Port-forward from the UI** to a pod or service, opened in a new tab
- [ ] **NetworkPolicies** viewer (which pods can talk to which)
- [ ] **PVCs / PVs / StorageClasses**: capacity, status, the pod each is mounted in

## 5. Observability 🟡

- [ ] **metrics-server** integration: CPU/memory per pod, container and node, with sparklines and usage vs requests/limits
- [ ] **Nodes view**: capacity/allocatable, conditions (Memory/Disk/PID pressure), taints, cordon/uncordon/drain (ADMIN)
- [ ] **Cluster events** stream with filters (Warnings only, namespace, kind)
- [ ] **Multi-pod logs**: tail every pod of an application in one view, color-coded per pod
- [ ] **Log tools**: regex search, time-range (`sinceTime`), JSON log pretty-printing, saved searches
- [ ] **Alerts in the UI**: CrashLoopBackOff, OOMKilled, ImagePull errors, restarts above a threshold. Optional webhook (Slack/Teams)

## 6. Interactive tools ⚪

- [ ] **Web terminal** (exec shell) using xterm.js over WebSocket, ADMIN only, audited
- [ ] **File browser** in a container (list/download via exec)
- [ ] **Helm releases**: list, values, history, rollback

## 7. Security & identity 🟡

- [ ] **SSO / OIDC** (Keycloak, Google, GitHub, Entra ID) with group → role mapping
- [ ] Optionally act with the **user's own Kubernetes identity** (impersonation) instead of Red Skull's service account
- [ ] **TLS** built in (or an Ingress example with cert-manager)
- [ ] Security headers (CSP, HSTS) and a dependency-scanning job in CI

## 8. Scale & operations ⚪

- [ ] **High availability**: Spring Session (Redis/JDBC) and a shared login-encryption key (Secret), so replicas > 1 work
- [ ] **Watches instead of polling** (informers + SSE push to the UI) for big clusters
- [ ] **Multi-cluster**: kubeconfig context switcher, per-cluster health, and a cluster column in lists
- [ ] **Helm chart** for Red Skull itself (values for RBAC level, Ingress, TLS, auth Secret)
- [ ] Prometheus metrics for Red Skull (`/actuator/prometheus`)

## 9. UX ⚪

- [ ] Keyboard shortcuts (`/` search, `j/k` move, `l` logs, `e` env, `Esc` close)
- [ ] Favorites / pinned namespaces and apps; saved filters
- [ ] Resizable split between the list and the detail panel; full-screen logs
- [ ] Mobile-friendly read-only layout

---

### Done in 1.8.0 ✅

- Graph view as a map of Kubernetes resources: apps as circles (kind, name, version, health, one ring segment per pod) that open into a tree of their resources, layered by configured connections, with square links.
- UI revamp: one toolbar (namespace, filter, cluster strip, List / Graph), a status bar, each fact shown once.

### Done in 1.7.0 ✅

- Prometheus metrics on `/actuator/prometheus` for the monitoring stack (monitoring-infrastructure).

### Done in 1.6.1 ✅

- Pause / resume a whole namespace (an environment) to free its memory, with the replica counts remembered.
- `make metrics-server` for `kubectl top` on kind; lighter JVM settings and right-sized requests.

### Done in 1.6.0 ✅

- Namespaces grouped by their `group` / `env` labels in the sidebar, with environment chips.
- Runs in `infra-dev` (Kustomize overlay), with the namespace's network policy and quota.

### Done in 1.5.0 ✅

- [x] Restart one pod, restart all (rollout restart), scale, delete pod: ADMIN-only, confirmed, audited (`rs_action_event`)
- [x] Apps scaled to 0 stay visible in the list and the graph, with Scale to bring them back
- [x] The image is tagged with the real version, so Red Skull shows its own version

### Done in 1.4.0 ✅

- [x] Graph view: namespaces, apps and pods as a pannable, zoomable map, with app-to-app connections from env vars and ConfigMaps
- [x] Select several namespaces at once
- [x] App versions in the list and the graph (version label, else image tag)
- [x] Settings dialog (sign-in details + change password)

### Done in 1.3.0 ✅

- [x] Light theme with a Dark / Light switch, and JetBrains Mono

### Done in 1.2.0 ✅

- [x] Users in PostgreSQL (from PGaas) with bcrypt, self-service password change, lockout and login rate limiting
- [x] Sign-in history that survives restarts

### Done in 1.0.0 ✅

- [x] Pods grouped by namespace › application with health counters
- [x] Live logs (SSE), previous instance, search, download
- [x] Declared and runtime env with Secret masking
- [x] Pod overview and events
- [x] Login with ADMIN/VIEWER roles, session details in the profile menu (top right)
- [x] Encrypted, replay-safe password submission
- [x] Dev quick-login (dev profile only)
- [x] Docker image, in-cluster manifest with RBAC, kind setup
