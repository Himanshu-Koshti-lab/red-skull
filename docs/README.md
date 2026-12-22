# Red Skull documentation

Start with the [README](../README.md) to run Red Skull. Each page below covers **one topic**. Pick the group that fits what you're doing.

## Using Red Skull

| Page | Read it to… |
|---|---|
| [Getting started](getting-started.md) | go from a new machine to a running Red Skull |
| [Sign-in and session](sign-in.md) | sign in, read your session, change your password, switch theme |
| [Pod list](pods.md) | find pods by namespace and application |
| [Pod details](pod-details.md) | read a pod's overview, live logs, env vars and events |

## Running Red Skull

| Page | Read it to… |
|---|---|
| [Configuration](configuration.md) | look up any setting, add users, pick a profile (the only list of settings) |
| [Deployment](deployment.md) | run the jar, the Docker image or the in-cluster install; set RBAC |
| [Security](security.md) | understand roles, the encrypted login, lockout and sessions |
| [Troubleshooting](troubleshooting.md) | fix a common problem |

## Working on Red Skull

| Page | Read it to… |
|---|---|
| [API](api.md) | call any endpoint |
| [Development](development.md) | find your way around the code, run the dev servers, cut a release |
| [Roadmap](roadmap.md) | see what's planned |

## How these pages are organised

The pages follow the SOLID principles, applied to writing:

- **Single responsibility.** Each page covers one topic. Facts don't repeat: a setting is described only in
  [configuration.md](configuration.md), and an endpoint only in [api.md](api.md). Other pages link to them.
- **Open for extension.** A new feature gets a new page and a new row above, so existing pages don't need rewriting.
- **Same shape everywhere.** Every page opens with what it covers, then gives steps or tables, then a *See also* line.
- **Separate audiences.** Users, operators and developers each have their own group, so nobody has to read past what
  they don't need.
- **Depend on the source of truth.** Pages describe behaviour and link to the reference pages; they don't copy
  defaults that could drift.

Screenshots are in [screenshots/](screenshots/). They were taken against a 3-node kind cluster, in the light theme.
