# Red Skull

**A web console for Kubernetes.** It shows namespaces, applications, pods, live logs and environment variables,
behind a login with ADMIN and VIEWER roles.

- **A dependency map of your apps**, with health, restarts, the blast radius of each app, and a search that shows an app with the apps it connects to.
- **Live logs** with search, earlier container instances and download; **env vars** with their source, and Secrets masked.
- **Secure sign-in.** Passwords are encrypted in the browser, users are stored in PostgreSQL (from [PGaas](https://github.com/Himanshu-Koshti-lab/PGaas)), and repeated failures lock the account.

**Watch the video** (72 seconds, with sound):

https://github.com/user-attachments/assets/ec1cfb39-3c3e-4887-b0a2-89b2347162c3

![Red Skull: the map of apps](docs/screenshots/43-map-view.png)

| Sign-in | Live logs |
|---|---|
| ![Login page](docs/screenshots/01-login.png) | ![Live logs of a pod](docs/screenshots/04-logs-live.png) |

**ⓘ About** (top right, or `#about`) shows how an app shows up in Red Skull: a moving diagram of who talks to whom, the steps with copyable snippets, code examples and how each call is secured.

| The About page | Who talks to whom, in order |
|---|---|
| ![About: what Red Skull is and how to connect your app](docs/screenshots/46-about.png) | ![The moving diagram of the messages between your app and Red Skull](docs/screenshots/47-about-flow.gif) |

See all 28 screenshots on one page: [docs/screenshots.md](docs/screenshots.md).

## Run it

Needs Docker, kind and kubectl. On a new machine, [Getting started](docs/getting-started.md) installs everything step by step.

Red Skull stores its users in a PostgreSQL database that **PGaas** creates for it, so set PGaas up first:

1. Deploy PGaas to the cluster (`make deploy` in the PGaas repo).
2. Ask a PGaas admin for an app token for `red-skull/dev`. They issue it in PGaas under **Registry**.

```bash
make cluster                       # kind cluster "learn" (skip it if you already have one)
make pgaas-token                   # paste the PGaas app token (it isn't shown)
kubectl -n infra-dev create secret generic red-skull-auth \
  --from-literal=admin-password='choose-an-admin-password' \
  --from-literal=viewer-password='choose-a-viewer-password'
make deploy                        # build → load into kind → apply → wait for the database
make port-forward                  # → http://localhost:8091
```

Open **http://localhost:8091** and sign in as `admin` or `viewer` with those passwords. They are used only to
create the two users on the first start. After that, users change their own password in the profile menu (Settings).

**Development mode** (Java 25 and Node 22+; deploy once first): run `make backend` and `make frontend`, then open
http://localhost:5173. See [development.md](docs/development.md).

## Documentation

| | |
|---|---|
| [Getting started](docs/getting-started.md) | A new machine to a running Red Skull, step by step |
| [Sign-in and session](docs/sign-in.md) | Login, lockout, change password |
| [Map and namespaces](docs/pods.md) | The map, namespaces, search, actions |
| [Pod details](docs/pod-details.md) | Overview, live logs, env vars, events |
| [Configuration](docs/configuration.md) | Every setting, users, profiles |
| [Deployment](docs/deployment.md) | Jar, Docker, Kubernetes, RBAC |
| [Security](docs/security.md) | Roles, encrypted login, lockout, sessions |
| [API](docs/api.md) | REST and SSE endpoints |
| [Development](docs/development.md) | Code layout, dev loop, releasing |
| [Troubleshooting](docs/troubleshooting.md) | Common problems and fixes |
| [Roadmap](docs/roadmap.md) | What's next |

All pages: **[docs/](docs/README.md)** · Changes: [CHANGELOG.md](CHANGELOG.md) ·
Running it with the other platforms: [platform-docs](https://github.com/Himanshu-Koshti-lab/platform-docs) ([how apps use the platforms, with charts](https://github.com/Himanshu-Koshti-lab/platform-docs/blob/main/docs/app-integration-flow.md))
