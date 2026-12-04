# Changelog

All notable changes to Red Skull. Versions follow [Semantic Versioning](https://semver.org/).

## [1.0.1] - 2026-12-04

No application changes. Documentation and tooling only.

### Added
- Fresh-Linux setup guide in `README.md`: Docker, kubectl, kind, a local cluster, then Red Skull in-cluster or in dev mode (Ubuntu/Debian and Arch).
- `docs/` folder: features (with screenshots), deployment, configuration, security, API, development, troubleshooting.
- `docs/TODO.md` roadmap: deployment management, env & config management, YAML, networking, observability, SSO, HA.
- `deploy/kind-cluster.yaml` and `make cluster` (1 control plane + 2 workers).
- This changelog.

### Removed
- Demo workload (`deploy/demo.yaml`) and the `make demo` target.

## [1.0.0] - 2026-12-04

First release.

- Pods grouped by namespace › application, with kubectl-style status, health counters and live refresh.
- Live container logs over SSE (tail, previous, timestamps, search, pause, download).
- Declared env (ConfigMap / Secret / fieldRef / resourceFieldRef resolved) and runtime env via exec, with Secret masking.
- Pod overview and events.
- Sign-in with ADMIN / VIEWER roles; login details on the landing page.
- Password RSA-OAEP encrypted in the browser with a single-use challenge; plain passwords rejected.
- Dev-profile quick login.
- Dockerfile, in-cluster manifest with RBAC, Makefile.

[1.0.1]: https://github.com/Himanshu-Koshti-lab/red-skull/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/Himanshu-Koshti-lab/red-skull/releases/tag/v1.0.0
