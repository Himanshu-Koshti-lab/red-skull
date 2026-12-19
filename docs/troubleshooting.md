# Troubleshooting

Common problems, by symptom.

| Symptom | Cause / fix |
|---|---|
| Header shows **cluster unreachable** | Red Skull can't reach the API server. Run `kubectl get nodes` as the same user; check `kubectl config current-context`; for kind, `docker ps` shows the node containers |
| `permission denied ... /var/run/docker.sock` | Your user isn't in the `docker` group: `sudo usermod -aG docker $USER`, then log out and back in |
| `kind create cluster` fails or nodes stay `NotReady`, *too many open files* | Raise the inotify limits ([getting started, step 3](getting-started.md#3-kubectl-and-kind)) |
| Port **8090 already in use** | Start with another port: `PORT=8095 java -jar …`, or stop the other process (`ss -ltnp 'sport = :8090'`) |
| Login says **Secure sign-in needs HTTPS (or localhost)** | You opened Red Skull over plain HTTP on a non-localhost address. Use HTTPS, `kubectl port-forward`, or an SSH tunnel |
| Login says **Login challenge … expired** | The challenge is only valid for 60s and only once. Sign in again |
| Don't know the in-cluster passwords | The seed: `kubectl -n infra-dev get secret red-skull-auth -o jsonpath='{.data.admin-password}' \| base64 -d`. If the user changed it since, reset it ([configuration.md](configuration.md#forgot-the-admin-password)) |
| Login says **The account is locked** | 5 wrong passwords in a row. Wait for the lock to end (15 min), or clear it: `UPDATE rs_user SET failed_attempts=0, locked_until=NULL WHERE username='…'` |
| Login says **Too many attempts from this address** | The per-address rate limit (10 / 5 min). Wait for the time shown. Behind `kubectl port-forward` all clients share it |
| Pod stuck in **CreateContainerConfigError** | The Secret `red-skull-db` doesn't exist yet: `kubectl -n infra-dev logs deploy/red-skull -c pgaas-agent`. `401/403` → token wrong or not issued (`make pgaas-token`); `403 not in registry` → `red-skull/dev` missing from PGaas `registry/databases.json` |
| `make backend` says **no Secret red-skull-db** | Deploy once to kind (`make deploy`); local runs share that database |
| Startup fails with **Connection refused** to PostgreSQL | Locally: the port-forward to PGaas died; rerun `make backend`. In-cluster: check `kubectl -n pgaas get pods` |
| No dev accounts on the login page | Quick-login is off everywhere, the `dev` profile included. Set `REDSKULL_SECURITY_DEV_QUICK_LOGIN=true` for a local run only |
| **Runtime env**: *Could not exec `env`* | The image has no `env` binary (distroless/scratch), or the container isn't running. Use *Declared* |
| **Runtime env** greyed out | You're a VIEWER, the container isn't running, or `REDSKULL_ALLOW_EXEC=false` |
| Secret values show **Cannot read Secret** | Red Skull's identity has no `get secrets` permission (read-only RBAC) |
| Log stream shows **disconnected** | The pod was deleted or restarted, or a proxy cut the connection. Press *Reconnect*. Proxies must not buffer `text/event-stream` |
| **previous** checkbox disabled | The container hasn't restarted, so there are no previous logs |
| Events tab empty | Kubernetes keeps events for about 1 hour by default |
| `make deploy` pod stuck in `ImagePullBackOff` | The image isn't in the cluster: check `KIND_CLUSTER` matches `kind get clusters`. For non-kind clusters, push the image to a registry |
