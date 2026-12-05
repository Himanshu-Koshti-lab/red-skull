# Pod details

The panel that opens when you click a pod, with four tabs: Overview, Logs, Env and Events. Its header shows the pod
name and status, plus the namespace, app, node and age. *Esc* or ✕ closes it.

## Overview

![Pod overview](screenshots/03-pod-overview.png)

- **The pod:** namespace, phase, node, pod and host IP, age, QoS class, service account, restart policy and owner.
- **Each container:** its state (with reason and message), restarts, last termination (reason, exit code, when),
  image, ports, requests and limits, command and args.
- **Then:** conditions, labels and annotations.

## Logs

![Live log stream](screenshots/04-logs-live.png)

| Control | Does |
|---|---|
| **follow** | Streams new lines as the container writes them, like `kubectl logs -f`. Turn it off for a snapshot |
| **tail** | How much history to start with: 100, 500, 1000 or 5000 lines |
| **previous** | Logs of the previous container instance, after a crash or restart (`--previous`) |
| **timestamps** / **wrap** | Show Kubernetes' timestamps / wrap long lines |
| **Pause / Resume** | Freeze the view. New lines are buffered and counted (`Resume (+42)`) |
| **Clear** / **Download** / **Reconnect** | Clear the view only / save `<pod>_<container>.log` / restart a dropped stream |

- Lines are coloured by level: ERROR and FATAL red, WARN amber, DEBUG and TRACE dim.
- The view scrolls along while you're at the bottom. Scroll up to read, then use *Jump to latest* to catch up.
- The browser keeps at most 10,000 lines.
- **Search** highlights matches. Tick *only matches* to hide the other lines.

![Search in logs](screenshots/05-logs-search.png)

Pick the container with the chips at the top right. Init containers are tagged.

![Logs of a system pod, with its container chip](screenshots/09-system-pod-logs.png)

## Env

![Declared env](screenshots/06-env-declared.png)

**Declared (spec)** reads `env` and `envFrom` from the pod spec and resolves every value:

| Source | Shown as |
|---|---|
| `value:` | `VALUE` |
| `configMapKeyRef` / `envFrom.configMapRef` | `CONFIGMAP` + `configmap/<name>:<key>` |
| `secretKeyRef` / `envFrom.secretRef` | `SECRET` + `secret/<name>:<key>`, masked as `••••••••` |
| `fieldRef` (`metadata.name`, `status.podIP`, …) | `FIELD` + the field path |
| `resourceFieldRef` (`limits.memory`, …) | `RESOURCE` + the resource |

`envFrom` prefixes are applied, and explicit `env` entries override `envFrom`, as in Kubernetes.

![Runtime env](screenshots/07-env-runtime.png)

**Runtime (exec env)** runs `env` inside the container. It shows what the process really sees, including variables
from the image (`JAVA_HOME`, `PATH`, …) and the ones Kubernetes injects. Values from Secrets are still masked.
Distroless and scratch images have no `env` binary, and Red Skull says so instead of failing.

**reveal secrets** (ADMIN only) decodes Secret values. **Copy as .env** copies all the unmasked variables.

![Viewer sees masked values, runtime disabled](screenshots/11-viewer-env-masked.png)

A **VIEWER** never sees Secret values, and *Runtime* is disabled. The server enforces both, not just the UI.

## Events

![Pod events](screenshots/08-events.png)

The pod's Kubernetes events (scheduling, image pulls, starts, back-offs, probe failures), newest first, with count,
age and source. Kubernetes keeps events for about an hour.

*See also:* [pods.md](pods.md) · [security.md](security.md#users-and-roles) · [api.md](api.md#logs)
