# Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Header shows **cluster unreachable** | Red Skull can't reach the API server. Run `kubectl get nodes` as the same user; check `kubectl config current-context`; for kind, `docker ps` shows the node containers |
| `permission denied ... /var/run/docker.sock` | Your user isn't in the `docker` group: `sudo usermod -aG docker $USER`, then log out and back in |
| `kind create cluster` fails or nodes stay `NotReady`, *too many open files* | Raise the inotify limits (setup guide, step 3) |
| Port **8090 already in use** | Start with another port: `PORT=8095 java -jar …`, or stop the other process (`ss -ltnp 'sport = :8090'`) |
| Login says **Secure sign-in needs HTTPS (or localhost)** | You opened Red Skull over plain HTTP on a non-localhost address. Use HTTPS, `kubectl port-forward`, or an SSH tunnel |
| Login says **Login challenge … expired** | The challenge is only valid for 60s and only once. Sign in again |
| Generated passwords change every restart | Set `REDSKULL_ADMIN_PASSWORD` / `REDSKULL_VIEWER_PASSWORD` or the `red-skull-auth` Secret |
| Don't know the in-cluster passwords | `kubectl -n red-skull get secret red-skull-auth -o jsonpath='{.data.admin-password}' \| base64 -d` |
| No dev accounts on the login page | Quick-login only works with the `dev` profile (`make run`, `make backend`, or `--spring.profiles.active=dev`) |
| **Runtime env**: *Could not exec `env`* | The image has no `env` binary (distroless/scratch), or the container isn't running. Use *Declared* |
| **Runtime env** greyed out | You're a VIEWER, the container isn't running, or `REDSKULL_ALLOW_EXEC=false` |
| Secret values show **Cannot read Secret** | Red Skull's identity has no `get secrets` permission (read-only RBAC) |
| Log stream shows **disconnected** | The pod was deleted or restarted, or a proxy cut the connection. Press *Reconnect*. Proxies must not buffer `text/event-stream` |
| **previous** checkbox disabled | The container hasn't restarted, so there are no previous logs |
| Events tab empty | Kubernetes keeps events for about 1 hour by default |
| `make deploy` pod stuck in `ImagePullBackOff` | The image isn't in the cluster: check `KIND_CLUSTER` matches `kind get clusters`. For non-kind clusters, push the image to a registry |
