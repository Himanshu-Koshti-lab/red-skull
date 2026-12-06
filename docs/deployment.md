# Deployment

Three ways to run Red Skull: as a jar, as a Docker container, or inside Kubernetes. All three serve the UI and the API
on one port (`8090` in the container). The settings are in [configuration.md](configuration.md).

## 1. Jar

Requires Java 25+.

```bash
make build                                     # → backend/target/red-skull-1.5.0.jar (UI bundled inside)
REDSKULL_ADMIN_PASSWORD='…' REDSKULL_VIEWER_PASSWORD='…' \
  SPRING_DATASOURCE_URL=jdbc:postgresql://…/red-skull-dev-host-request-db SPRING_DATASOURCE_USERNAME=… SPRING_DATASOURCE_PASSWORD=… \
  java -jar backend/target/red-skull-1.5.0.jar
```

Or download the release jar instead of building it:

```bash
gh release download v1.5.0 -R Himanshu-Koshti-lab/red-skull -p 'red-skull-1.5.0.jar*'
sha256sum -c red-skull-1.5.0.jar.sha256
```

It uses `~/.kube/config` (current context).

## 2. Docker

```bash
make image                                     # docker build -t red-skull:<version> . (version from backend/pom.xml)
docker run --rm -p 8090:8090 \
  -v "$HOME/.kube/config:/home/app/.kube/config:ro" \
  -e REDSKULL_ADMIN_PASSWORD='…' -e REDSKULL_VIEWER_PASSWORD='…' \
  red-skull:1.5.0
```

The multi-stage `Dockerfile`:

1. `node:24-alpine` builds the UI.
2. `eclipse-temurin:25-jdk` builds the jar with the UI inside.
3. `eclipse-temurin:25-jre` runs it as non-root user `10001`.

> With kind, the kubeconfig points at `127.0.0.1:<port>`, which isn't reachable from inside a container. Add
> `--network host`, or prefer the in-cluster deployment below.

## 3. Kubernetes (in-cluster)

Red Skull needs its PostgreSQL database from [PGaas](https://github.com/Himanshu-Koshti-lab/PGaas): PGaas running in
the cluster, `red-skull/dev` in its registry, and an app token from a PGaas admin (Registry → red-skull/dev → issue token).

```bash
make pgaas-token                                 # once: stores the token in Secret red-skull-pgaas-token
kubectl -n red-skull create secret generic red-skull-auth \
  --from-literal=admin-password='…' --from-literal=viewer-password='…'   # seed passwords, first start only
make deploy KIND_CLUSTER=learn                  # build image, kind load, apply, wait for the database and rollout
make port-forward                               # → http://localhost:8091
```

`make deploy` runs: `docker build` → `kind load docker-image` → `kubectl apply -f deploy/red-skull.yaml -f deploy/30-pgaas-agent.yaml` →
`rollout restart` → waits for the agent, then for Red Skull. On a cluster that isn't kind, push the image to a registry and set
`image:` in the manifest instead of using `kind load`.

`deploy/red-skull.yaml` contains:

| Object | Notes |
|---|---|
| `Namespace red-skull` | |
| `ServiceAccount red-skull` | Identity used for every Kubernetes call |
| `ClusterRole` / `ClusterRoleBinding red-skull` | See RBAC below |
| `Deployment red-skull` | 1 replica; reads the Secret `red-skull-db` with `envFrom` (waits until it exists); startup/readiness/liveness probes on `/actuator/health/*`; non-root, read-only root FS; requests 50m CPU / 192Mi, limit 512Mi |
| `Service red-skull` | ClusterIP, port 80 → 8090 |

`deploy/30-pgaas-agent.yaml` runs **pgaas-agent** (`pgaas-agent:0.11.0`) with its own ServiceAccount, a Role that may
only create Secrets and read/patch `red-skull-db`, and a Service PGaas delivers the credentials to.

Seed passwords come from the optional Secret `red-skull-auth` (`admin-password`, `viewer-password`) and are used only
when a user is created. Without it, random passwords are logged once: `kubectl -n red-skull logs deploy/red-skull | grep "generated password"`.

Remove it with `make undeploy`. The database stays in PGaas, so users and history survive a redeploy.

### RBAC

| Rule | Needed for |
|---|---|
| `get, list, watch` on `namespaces, pods, pods/log, events, configmaps, nodes, services` | Everything read-only; `services` for the graph view's connections |
| `get` on `secrets` | Resolving Secret-backed env (masked or revealed), listing `envFrom` secret keys |
| `get, create` on `pods/exec` | Runtime env |
| `get, list, patch` on `deployments, statefulsets, daemonsets, replicasets` (apps) | Restart and scale; `list` finds apps scaled to 0 |
| `delete` on `pods` | Restart pod and Delete pod |

**Read-only install**: delete the `secrets`, `pods/exec`, `apps` patch and `pods` delete rules and set
`REDSKULL_ALLOW_SECRET_REVEAL=false`, `REDSKULL_ALLOW_EXEC=false`, `REDSKULL_ALLOW_ACTIONS=false`. Secret-backed variables then show a "cannot read Secret" warning instead of a masked value.

**Namespace-scoped install**: replace the ClusterRole/Binding with a Role/RoleBinding per namespace. The namespace
list and the *All namespaces* view need cluster-wide `list`, so users should then pick their namespace.

### Exposing it

The Service is `ClusterIP`. Use `port-forward`, or an Ingress **with TLS**. The encrypted login needs a secure
context (HTTPS or localhost), and HTTPS protects the session cookie.

## Production notes

- **Single replica.** Sessions, the login-encryption key and the rate-limit counters are in memory ([roadmap](roadmap.md#8-scale--operations-) for HA).
  Users and sign-in history are in PostgreSQL, so they survive restarts.
- Memory: about 150–250 MiB in use. `-XX:MaxRAMPercentage=75` sizes the heap from the container limit.
- Logs are streamed straight from the Kubernetes API, and nothing is stored. Each open log view holds one watch connection.
