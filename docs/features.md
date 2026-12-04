# Features

## Sign-in

![Login page in development mode](screenshots/01-login.png)

- Username/password sign-in. The password is encrypted in the browser before it's sent (see [security.md](security.md)).
- With the **dev profile**, the page lists both accounts. **Tap one to sign in.** This is never shown in production mode.
- Wrong passwords show *Invalid username or password*. Expired sessions return here with a notice.

## Landing page: login details + applications

![Landing page as admin](screenshots/02-dashboard.png)

**Login details** at the top of the landing page:

| Field | Meaning |
|---|---|
| Signed in as / role | `ADMIN` (can reveal secrets, read runtime env) or `VIEWER` (read-only) |
| Signed in | Time of this sign-in |
| From | Client IP (`localhost` for loopback) and browser/OS |
| Previous login | Your last successful sign-in and its IP. Kept in memory, so it resets on restart |
| Session | Idle timeout (30 min by default) |
| ⚠ failed attempts | Wrong-password attempts on *your* account since your previous login |

The **header** shows the cluster context, Kubernetes version and node count, plus the signed-in user and *Sign out*.
The **counters** show pods, containers, healthy, pending, failing and total restarts for the current filter.

### Namespace › application grouping

![Applications collapsed](screenshots/10-collapsed-apps.png)

Pods are grouped by **namespace**, then by **application**. The application name comes from the first of these labels
that is set: `app.kubernetes.io/name`, `app`, `k8s-app`, `app.kubernetes.io/instance`, `component`. If none is set,
the owning workload's name is used.

The tag next to an app shows how it runs:

| Tag | Meaning |
|---|---|
| `DEPLOYMENT` | Pods from a ReplicaSet created by a Deployment (the pod-template hash is stripped) |
| `DAEMONSET`, `STATEFULSET`, `JOB`, `CRONJOB` | The owning controller |
| `STATIC POD` | Pods owned by a Node (control-plane components in kind) |
| `DEPLOYMENT/COREDNS` | The app label (`kube-dns`) differs from the workload name (`coredns`) |

Each namespace row shows app and pod counts, healthy/pending/failing dots and restarts. Each app row shows pods,
ready containers and restarts. Click a row to collapse or expand it. *Expand all*, *Collapse namespaces* and
*Collapse apps* act on everything. The collapsed state is remembered in the browser.

Other list features:

- **Namespace selector** and **filter box**. The filter matches pod, namespace, status, node or image.
- **Sortable columns** (pod, status, restarts, node, age). Sorting applies within each app.
- **Status like `kubectl get pods`**: `Running`, `CrashLoopBackOff`, `ImagePullBackOff`, `Init:…`, `Terminating`, `Evicted`, …
- **Live refresh** every 5s (the *live* toggle). Turn it off to freeze the view.
- **Deep links**: the URL keeps namespace, filter, pod, tab and container.

## Pod details

### Overview

![Pod overview](screenshots/03-pod-overview.png)

Namespace, phase, node, pod/host IP, age, QoS class, service account, restart policy and owner. For each container:
state (with reason and message), restarts, last termination (reason, exit code, when), image, ports, requests and
limits, command and args. Below that: conditions, labels and annotations.

### Live logs

![Live log stream](screenshots/04-logs-live.png)

- **follow**: streams new lines as the container writes them (Server-Sent Events, like `kubectl logs -f`).
  Turn it off for a snapshot.
- **tail**: 100 / 500 / 1000 / 5000 lines of history to start with.
- **previous**: logs of the previous container instance after a crash or restart (`--previous`).
- **timestamps**: Kubernetes' own timestamps. **wrap**: wrap long lines.
- **Pause / Resume**: freeze the view. New lines are buffered and the count is shown (`Resume (+42)`).
- **Clear** (view only), **Download** (`<pod>_<container>.log`), **Reconnect** if the stream drops.
- Lines are colored by level: ERROR/FATAL red, WARN amber, DEBUG/TRACE dim.
- The view auto-scrolls while you're at the bottom. Scroll up to read, then use *Jump to latest*.
- At most 10,000 lines are kept in the browser.

![Search in logs](screenshots/05-logs-search.png)

**Search** highlights matches. With *only matches*, other lines are hidden.

![System pod logs](screenshots/09-system-pod-logs.png)

Pick the container with the chips at the top right (init containers are tagged).

### Environment variables

![Declared env](screenshots/06-env-declared.png)

**Declared (spec)** reads `env` and `envFrom` from the pod spec and resolves every value:

| Source | Shown as |
|---|---|
| `value:` | `VALUE` |
| `configMapKeyRef` / `envFrom.configMapRef` | `CONFIGMAP` + `configmap/<name>:<key>` |
| `secretKeyRef` / `envFrom.secretRef` | `SECRET` + `secret/<name>:<key>`, masked `••••••••` |
| `fieldRef` (`metadata.name`, `status.podIP`, labels…) | `FIELD` + the field path |
| `resourceFieldRef` (`limits.memory`…) | `RESOURCE` + the resource |

An `envFrom` prefix is applied and explicit `env` entries override `envFrom`, the same as in Kubernetes.

![Runtime env](screenshots/07-env-runtime.png)

**Runtime (exec env)** runs `env` inside the container and shows what the process really sees, including variables
from the image (`JAVA_HOME`, `PATH`…) and the ones Kubernetes injects (`KUBERNETES_SERVICE_HOST`…). Values that come
from Secrets are still masked. Distroless and scratch images have no `env` binary, so Red Skull explains that
instead of failing.

**reveal secrets** (ADMIN only) decodes Secret values. **Copy as .env** copies all unmasked variables.

![Viewer sees masked values, runtime disabled](screenshots/11-viewer-env-masked.png)

A **VIEWER** never sees Secret values, and *Runtime* is disabled. The server enforces both, not just the UI.

### Events

![Pod events](screenshots/08-events.png)

The pod's Kubernetes events (scheduling, pulls, starts, back-offs, probe failures…), newest first, with count, age
and source. Kubernetes keeps events for about an hour.

## Viewer landing page

![Viewer landing page](screenshots/12-viewer-landing.png)

The same console, with the read-only note in the login details and `VIEWER` in the header.
