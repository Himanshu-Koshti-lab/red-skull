# Red Skull

A web console for Kubernetes: namespaces, applications, pods, live logs and environment variables, behind a login.

![Red Skull dashboard](docs/screenshots/02-dashboard.png)

This page takes a **fresh Linux machine** to a running Red Skull: Docker → kubectl → a local Kubernetes cluster (kind) → PGaas → Red Skull.
Red Skull keeps its users (bcrypt hashes) and sign-in history in PostgreSQL, which it gets from [PGaas](https://github.com/Himanshu-Koshti-lab/PGaas).
Everything else (features, configuration, security, API, development, roadmap) is in **[docs/](docs/README.md)**.

Commands are given for **Ubuntu/Debian** (`apt`) and **Arch** (`pacman`). Run them as a normal user with `sudo`.

---

## 1. Base tools

```bash
# Ubuntu / Debian
sudo apt-get update
sudo apt-get install -y ca-certificates curl git make openssl

# Arch
sudo pacman -Syu --needed curl git make openssl
```

## 2. Docker

```bash
# Ubuntu / Debian: Docker's official apt repository
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin

# Arch
sudo pacman -S --needed docker docker-buildx
sudo systemctl enable --now docker.service
```

On **Debian**, replace `ubuntu` with `debian` in both URLs above.

Let your user run Docker without `sudo`, then check it works:

```bash
sudo usermod -aG docker "$USER"
newgrp docker                 # or log out and back in
docker run --rm hello-world
```

## 3. kubectl and kind

```bash
# kubectl (latest stable)
curl -LO "https://dl.k8s.io/release/$(curl -Ls https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl"
sudo install -m 0755 kubectl /usr/local/bin/kubectl && rm kubectl

# kind: Kubernetes nodes running as Docker containers
curl -Lo kind https://kind.sigs.k8s.io/dl/v0.33.0/kind-linux-amd64
sudo install -m 0755 kind /usr/local/bin/kind && rm kind

kubectl version --client && kind version
```

On ARM machines, use `arm64` instead of `amd64` in both URLs.

Multi-node kind clusters need more inotify watches than most distros allow by default. Raise the limit once:

```bash
echo -e "fs.inotify.max_user_watches = 524288\nfs.inotify.max_user_instances = 512" \
  | sudo tee /etc/sysctl.d/99-kind.conf && sudo sysctl --system
```

## 4. Get Red Skull and create the cluster

The repository is private. Sign in to GitHub with access to it first (`gh auth login`, or an SSH key).

```bash
git clone https://github.com/Himanshu-Koshti-lab/red-skull.git
cd red-skull

make cluster                      # kind cluster "learn": 1 control plane + 2 workers
kubectl get nodes                 # 3 nodes, all Ready after ~1 minute
```

## 5. Its database: PGaas

Red Skull stores its users, password hashes, lockouts and sign-in history in a PostgreSQL database that
[PGaas](https://github.com/Himanshu-Koshti-lab/PGaas) creates for it. This is done once per cluster:

1. **PGaas runs in the cluster.** Follow the PGaas README (`make deploy` there).
2. **Red Skull is in the PGaas registry.** `registry/databases.json` in the PGaas repo lists
   `{"app": "red-skull", "env": "dev", "url": "http://red-skull-pgaas-agent.red-skull.svc.cluster.local:8080"}`.
3. **An app token.** A PGaas admin opens **Registry → red-skull/dev → issue token** and gives it to you, then:

```bash
make pgaas-token                  # asks for the token (not echoed), stores it in Secret red-skull-pgaas-token
```

On `make deploy`, the **pgaas-agent** next to Red Skull asks PGaas for `red-skull-dev-host-request-db` and writes the
connection details into the Secret `red-skull-db`; Red Skull starts as soon as it exists and Flyway creates its tables.
How the flow works, with diagrams: [PGaas docs/database-setup.md](https://github.com/Himanshu-Koshti-lab/PGaas/blob/main/docs/database-setup.md).

## 6. Run Red Skull

### Option A: inside the cluster (needs only Docker, kind, kubectl)

The Docker build compiles the UI and the backend itself, so Java and Node aren't needed on the machine.

```bash
# Seed passwords: used only to create the two users on the very first start. After that they live in the
# database and users change them in the UI (sidebar → Change password).
kubectl -n red-skull create secret generic red-skull-auth \
  --from-literal=admin-password='choose-an-admin-password' \
  --from-literal=viewer-password='choose-a-viewer-password'

make deploy                       # docker build → kind load → apply app + pgaas-agent → wait for the database
kubectl -n red-skull port-forward svc/red-skull 8091:80
```

Open **http://localhost:8091** and sign in as `admin` or `viewer` with the passwords above.

### Option B: on the machine, development mode (needs Java 25 + Node 22+, and Option A once)

Development mode uses the **same PGaas database** as the in-cluster Red Skull: `scripts/pgaas-db.sh` reads the
Secret `red-skull-db` from kind and port-forwards PGaas's PostgreSQL to `localhost:15432`. So deploy once with Option A first.

```bash
# Ubuntu / Debian: Java 25 (Eclipse Temurin) and Node 24
curl -fsSL https://packages.adoptium.net/artifactory/api/gpg/key/public \
  | sudo gpg --dearmor -o /etc/apt/keyrings/adoptium.gpg
echo "deb [signed-by=/etc/apt/keyrings/adoptium.gpg] https://packages.adoptium.net/artifactory/deb \
$(. /etc/os-release && echo "$VERSION_CODENAME") main" | sudo tee /etc/apt/sources.list.d/adoptium.list > /dev/null
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y temurin-25-jdk nodejs

# Arch
sudo pacman -S --needed jdk-openjdk nodejs npm

java -version && node -v
make run                          # builds UI + jar, connects to the PGaas database, starts on http://localhost:8090
```

Open **http://localhost:8090** and sign in with the same accounts as in the cluster. The login page's dev
quick-login lists a seed account only while its seed password (`admin@dev`, `viewer@dev` in dev mode) still works;
an account first created by Option A has the passwords you chose there.
Red Skull uses your current kubeconfig context (`kind-learn` after step 4).

## 7. Check it's working

- **Login page**: Red Skull logo and the sign-in form (plus dev accounts in Option B).
- **Landing page**: a sidebar with your namespaces and session, a temporary *Sign-in details* panel (recent activity from the database), then `kube-system`, `local-path-storage` (and `red-skull` with Option A) grouped by namespace › application.
- Click a pod, then **Logs**: lines stream live. Then **Env**: variables with their source.

| Login | Landing page |
|---|---|
| ![Login](docs/screenshots/01-login.png) | ![Landing](docs/screenshots/12-viewer-landing.png) |

## Clean up

```bash
make undeploy                     # remove Red Skull from the cluster
kind delete cluster --name learn  # remove the whole local cluster
```

## More

| | |
|---|---|
| [Features & screenshots](docs/features.md) | what every screen does |
| [Deployment](docs/deployment.md) | jar, Docker, Kubernetes, RBAC, production notes |
| [Configuration](docs/configuration.md) | every setting and env var |
| [Security](docs/security.md) | users, roles, encrypted login, dev quick-login |
| [API](docs/api.md) | REST + SSE endpoints |
| [Development](docs/development.md) | project layout, dev servers, make targets |
| [Troubleshooting](docs/troubleshooting.md) | common problems |
| [TODO / roadmap](docs/TODO.md) | deployment, env and config management and what comes next |
