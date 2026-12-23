# Deployment

Three ways to run Red Skull: as a jar, as a Docker container, or inside Kubernetes. All three serve the UI and the API
on one port (`8090` in the container). The settings are in [configuration.md](configuration.md).

## 1. Jar

Requires Java 25+.

```bash
make build                                     # → backend/target/red-skull-1.16.2.jar (UI bundled inside)
REDSKULL_ADMIN_PASSWORD='…' REDSKULL_VIEWER_PASSWORD='…' \
  SPRING_DATASOURCE_URL=jdbc:postgresql://…/red-skull-dev-host-request-db SPRING_DATASOURCE_USERNAME=… SPRING_DATASOURCE_PASSWORD=… \
  java -jar backend/target/red-skull-1.16.2.jar
```

Or download the release jar instead of building it:

```bash
gh release download v1.16.2 -R Himanshu-Koshti-lab/red-skull -p 'red-skull-1.16.2.jar*'
sha256sum -c red-skull-1.16.2.jar.sha256
```

It uses `~/.kube/config` (current context).

## 2. Docker

```bash
make image                                     # docker build -t red-skull:<version> . (version from backend/pom.xml)
docker run --rm -p 8090:8090 \
  -v "$HOME/.kube/config:/home/app/.kube/config:ro" \
  -e REDSKULL_ADMIN_PASSWORD='…' -e REDSKULL_VIEWER_PASSWORD='…' \
  red-skull:1.16.2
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

It goes into the namespace `infra-<env>`, shared with PGaas and the other infra apps. `ENV` picks the environment,
default `dev` (`make deploy ENV=dev`). One Red Skull per cluster is enough, because it watches every namespace; it
lives in `infra-dev` until there is a prod environment.

```bash
make pgaas-token                                 # once: stores the token in Secret red-skull-pgaas-token
kubectl -n infra-dev create secret generic red-skull-auth \
  --from-literal=admin-password='…' --from-literal=viewer-password='…'   # seed passwords, first start only
make deploy KIND_CLUSTER=learn                  # build image, kind load, apply, wait for the database and rollout
make port-forward                               # → http://localhost:8091
```

`make deploy` runs: `docker build` → `kind load docker-image` → `kubectl kustomize deploy/overlays/dev` with the image tag set → `kubectl apply` →
`rollout restart` → waits for the agent, then for Red Skull. On a cluster that isn't kind, push the image to a registry and set
`image:` in the manifest instead of using `kind load`.

The manifests use [Kustomize](https://kubectl.docs.kubernetes.io/references/kustomize/), built into `kubectl`:
`deploy/base/` is the same in every environment, without a namespace, and `deploy/overlays/dev/` adds the namespace
`infra-dev` (labels `group: infra`, `env: dev`), the PGaas address for the agent, and the Spring profile `dev`. Its
`namespace.yaml` also holds the shared NetworkPolicy, ResourceQuota and LimitRange of `infra-dev`. There are no qa or
prod overlays: one Red Skull watches every environment, and `make deploy ENV=qa` stops with an error.
`kubectl kustomize deploy/overlays/dev` shows the result.

`deploy/base/red-skull.yaml` contains:

| Object | Notes |
|---|---|
| `ServiceAccount red-skull` | Identity used for every Kubernetes call |
| `ClusterRole` / `ClusterRoleBinding red-skull` | See RBAC below |
| `Deployment red-skull` | 1 replica; reads the Secret `red-skull-db` with `envFrom` (waits until it exists); startup/readiness/liveness probes on `/actuator/health/*`; non-root, read-only root FS; requests 25m CPU / 320Mi, limit 512Mi |
| `Service red-skull` | ClusterIP, port 80 → 8090 |

**pgaas-agent** (`pgaas-agent:0.11.0`) runs as a sidecar in Red Skull's pod (an init container with
`restartPolicy: Always`, port 9080), like in the other apps. A pod has one ServiceAccount, so it runs as `red-skull`.
`deploy/base/pgaas-agent.yaml` binds that account to a Role that may only create Secrets and read/patch `red-skull-db`,
and keeps the Service `red-skull-pgaas-agent` (port 8080 → the sidecar) that PGaas delivers the credentials to. Its
logs: `kubectl -n infra-dev logs deploy/red-skull -c pgaas-agent`.

Seed passwords come from the optional Secret `red-skull-auth` (`admin-password`, `viewer-password`) and are used only
when a user is created. Without it, random passwords are logged once: `kubectl -n infra-dev logs deploy/red-skull | grep "generated password"`.

Remove it with `make undeploy`: its objects, cluster role and Secrets go, and the shared namespace stays. The database
stays in PGaas, so users and history survive a redeploy.

### RBAC

| Rule | Needed for |
|---|---|
| `get, list, watch` on `namespaces, pods, pods/log, events, configmaps, nodes, services` | Everything read-only; `services` for the Map view's connections |
| `get` on `secrets` | Resolving Secret-backed env (masked or revealed), listing `envFrom` secret keys |
| `get, create` on `pods/exec` | Runtime env |
| `get, list` on `deployments, statefulsets, daemonsets, replicasets` (apps) | Finding apps scaled to 0, and the workload behind a pod |
| `patch` on `deployments, statefulsets, daemonsets, replicasets` (apps) | Restart and scale |
| `delete` on `pods` | Restart pod and Delete pod |

**Read-only install**: delete the `secrets`, `pods/exec`, `apps` `patch` and `pods` `delete` rules and set
`REDSKULL_ALLOW_SECRET_REVEAL=false`, `REDSKULL_ALLOW_EXEC=false`, `REDSKULL_ALLOW_ACTIONS=false`. Secret-backed variables then show a "cannot read Secret" warning instead of a masked value.

**Namespace-scoped install**: replace the ClusterRole/Binding with a Role/RoleBinding per namespace. The namespace
list and the *All namespaces* view need cluster-wide `list`, so users should then pick their namespace.

### Exposing it

The Service is `ClusterIP`. Use `port-forward`, or an Ingress **with TLS**. The encrypted login needs a secure
context (HTTPS or localhost), and HTTPS protects the session cookie.

## Production notes

- **Single replica.** Sessions, the login-encryption key and the rate-limit counters are in memory ([roadmap](roadmap.md#8-scale--operations-) for HA).
  Users and sign-in history are in PostgreSQL, so they survive restarts.
- Memory: about 250–320 MiB in use (request 320 Mi, limit 512 Mi). `JAVA_TOOL_OPTIONS` in the `Dockerfile` sizes the heap
  to 60 % of the container limit, with the serial GC, the C1 compiler only and 512 KiB thread stacks.
- Logs are streamed straight from the Kubernetes API, and nothing is stored. Each open log view holds one watch connection.

## Monitoring

The monitoring stack (monitoring-infrastructure, one instance in `infra-dev`) reads `/actuator/prometheus` on port 8090 in every
environment: the pod template's `prometheus.io/*` annotations opt in, and each namespace's NetworkPolicy
`allow-monitoring` lets only that Prometheus in. The endpoint needs no login and holds counters and timings only.
Logs (stdout) and container CPU/memory are collected without any setting. In Grafana: dashboard *Kubernetes
apps*, app `red-skull`.
