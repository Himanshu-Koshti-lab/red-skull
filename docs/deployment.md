# Deployment

Three ways to run Red Skull. All serve the UI and API on one port (`8090` in the container).

## 1. Jar

Requires Java 25+.

```bash
make build                                     # → backend/target/red-skull-1.0.0.jar (UI bundled inside)
REDSKULL_ADMIN_PASSWORD='…' REDSKULL_VIEWER_PASSWORD='…' \
  java -jar backend/target/red-skull-1.0.0.jar
```

Or download the release jar instead of building it:

```bash
gh release download v1.0.0 -R Himanshu-Koshti-lab/red-skull -p 'red-skull-1.0.0.jar*'
sha256sum -c red-skull-1.0.0.jar.sha256
```

It uses `~/.kube/config` (current context).

## 2. Docker

```bash
make image                                     # docker build -t red-skull:dev .
docker run --rm -p 8090:8090 \
  -v "$HOME/.kube/config:/home/app/.kube/config:ro" \
  -e REDSKULL_ADMIN_PASSWORD='…' -e REDSKULL_VIEWER_PASSWORD='…' \
  red-skull:dev
```

The multi-stage `Dockerfile`:

1. `node:24-alpine` builds the UI.
2. `eclipse-temurin:25-jdk` builds the jar with the UI inside.
3. `eclipse-temurin:25-jre` runs it as non-root user `10001`.

> With kind, the kubeconfig points at `127.0.0.1:<port>`, which isn't reachable from inside a container. Add
> `--network host`, or prefer the in-cluster deployment below.

## 3. Kubernetes (in-cluster)

```bash
kubectl create namespace red-skull
kubectl -n red-skull create secret generic red-skull-auth \
  --from-literal=admin-password='…' --from-literal=viewer-password='…'
make deploy KIND_CLUSTER=learn                  # build image, kind load, apply, restart, wait
kubectl -n red-skull port-forward svc/red-skull 8091:80   # → http://localhost:8091
```

`make deploy` runs: `docker build` → `kind load docker-image` → `kubectl apply -f deploy/red-skull.yaml` →
`rollout restart` → `rollout status`. On a cluster that isn't kind, push the image to a registry and set
`image:` in the manifest instead of using `kind load`.

`deploy/red-skull.yaml` contains:

| Object | Notes |
|---|---|
| `Namespace red-skull` | |
| `ServiceAccount red-skull` | Identity used for every Kubernetes call |
| `ClusterRole` / `ClusterRoleBinding red-skull` | See RBAC below |
| `Deployment red-skull` | 1 replica; liveness/readiness probes on `/actuator/health/*`; non-root, read-only root FS, no privilege escalation; requests 50m CPU / 192Mi, limit 512Mi |
| `Service red-skull` | ClusterIP, port 80 → 8090 |

Passwords come from the optional Secret `red-skull-auth` (`admin-password`, `viewer-password`). Without it, random
passwords appear in the logs: `kubectl -n red-skull logs deploy/red-skull | grep Generated`.

Remove it with `make undeploy`.

### RBAC

| Rule | Needed for |
|---|---|
| `get, list, watch` on `namespaces, pods, pods/log, events, configmaps, nodes` | Everything read-only |
| `get` on `secrets` | Resolving Secret-backed env (masked or revealed), listing `envFrom` secret keys |
| `get, create` on `pods/exec` | Runtime env |

**Read-only install**: delete the `secrets` and `pods/exec` rules and set `REDSKULL_ALLOW_SECRET_REVEAL=false`,
`REDSKULL_ALLOW_EXEC=false`. Secret-backed variables then show a "cannot read Secret" warning instead of a masked value.

**Namespace-scoped install**: replace the ClusterRole/Binding with a Role/RoleBinding per namespace. The namespace
list and the *All namespaces* view need cluster-wide `list`, so users should then pick their namespace.

### Exposing it

The Service is `ClusterIP`. Use `port-forward`, or an Ingress **with TLS**. The encrypted login needs a secure
context (HTTPS or localhost), and HTTPS protects the session cookie.

## Production notes

- **Single replica.** Sessions, the login-encryption key and login history are in memory (see [TODO](TODO.md) for HA).
- Memory: about 150–250 MiB in use. `-XX:MaxRAMPercentage=75` sizes the heap from the container limit.
- Logs are streamed straight from the Kubernetes API, and nothing is stored. Each open log view holds one watch connection.
