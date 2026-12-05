# Red Skull documentation

Red Skull is a web console for Kubernetes. Backend: Spring Boot 4 (Java 25) + fabric8 Kubernetes client. Frontend: React 19 + Vite.
It ships as a single jar or container image.

New machine? Start with the [setup guide](../README.md).

| Document | Contents |
|---|---|
| [features.md](features.md) | Every screen, with screenshots |
| [deployment.md](deployment.md) | Running as a jar, a Docker container or in Kubernetes; RBAC; production checklist |
| [configuration.md](configuration.md) | All settings, env vars and Spring profiles |
| [security.md](security.md) | Users and roles, encrypted login, sessions, dev quick-login, threat model |
| [api.md](api.md) | REST and Server-Sent-Events endpoints |
| [development.md](development.md) | Project layout, dev workflow, make targets, how the pieces fit |
| [troubleshooting.md](troubleshooting.md) | Common problems and fixes |
| [TODO.md](TODO.md) | Roadmap: deployment / env / config management and more |

Screenshots live in [screenshots/](screenshots/). They were taken against a 3-node kind cluster running the system pods, Red Skull and a few other internal apps.
