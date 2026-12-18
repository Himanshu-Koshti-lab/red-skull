# Getting started

Takes a **fresh Linux machine** to a running Red Skull: Docker → kubectl and kind → a cluster → PGaas → Red Skull.
Commands are given for **Ubuntu/Debian** (`apt`) and **Arch** (`pacman`). Run them as a normal user with `sudo`.

## 1. Base tools

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl git make openssl   # Ubuntu / Debian
sudo pacman -Syu --needed curl git make openssl                                        # Arch
```

## 2. Docker

```bash
# Ubuntu / Debian: Docker's apt repository (on Debian, replace "ubuntu" with "debian" in both URLs)
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] \
https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin

# Arch
sudo pacman -S --needed docker docker-buildx && sudo systemctl enable --now docker.service
```

Let your user run Docker without `sudo`, then check that it works:

```bash
sudo usermod -aG docker "$USER" && newgrp docker      # or log out and back in
docker run --rm hello-world
```

## 3. kubectl and kind

```bash
curl -LO "https://dl.k8s.io/release/$(curl -Ls https://dl.k8s.io/release/stable.txt)/bin/linux/amd64/kubectl"
sudo install -m 0755 kubectl /usr/local/bin/kubectl && rm kubectl
curl -Lo kind https://kind.sigs.k8s.io/dl/v0.33.0/kind-linux-amd64
sudo install -m 0755 kind /usr/local/bin/kind && rm kind
kubectl version --client && kind version
```

On ARM machines, use `arm64` instead of `amd64`. Multi-node kind clusters need more inotify watches than most
distros allow, so raise the limit once:

```bash
echo -e "fs.inotify.max_user_watches = 524288\nfs.inotify.max_user_instances = 512" \
  | sudo tee /etc/sysctl.d/99-kind.conf && sudo sysctl --system
```

## 4. Get Red Skull and create the cluster

The repository is private, so sign in to GitHub first (`gh auth login`, or an SSH key).

```bash
git clone https://github.com/Himanshu-Koshti-lab/red-skull.git && cd red-skull
make cluster          # kind cluster "learn": 1 control plane + 2 workers
kubectl get nodes     # 3 nodes, all Ready after about a minute
```

## 5. Its database: PGaas

Red Skull keeps its users, password hashes, lockouts and sign-in history in a PostgreSQL database that
[PGaas](https://github.com/Himanshu-Koshti-lab/PGaas) creates for it. You do this once per cluster:

1. **Run PGaas in the cluster:** `make deploy` in the PGaas repo.
2. **Check the registry:** PGaas's `registry/databases.json` must list `red-skull/dev`. It already does.
3. **Get an app token:** a PGaas admin opens **Registry → red-skull/dev → issue token** and gives it to you. Then run:

```bash
make pgaas-token      # asks for the token (it isn't shown) and stores it in the Secret red-skull-pgaas-token
```

When you deploy, **pgaas-agent** runs next to Red Skull. It asks PGaas for `red-skull-dev-host-request-db`, then
writes the connection details to the Secret `red-skull-db`. Red Skull starts as soon as that Secret exists.
[How the flow works](https://github.com/Himanshu-Koshti-lab/PGaas/blob/main/docs/database-setup.md).

## 6. Run Red Skull

### In the cluster

The Docker build compiles the UI and the backend, so you don't need Java or Node on your machine.

```bash
# Seed passwords: used only to create the two users on the first start
kubectl -n infra-dev create secret generic red-skull-auth \
  --from-literal=admin-password='choose-an-admin-password' \
  --from-literal=viewer-password='choose-a-viewer-password'
make deploy
make port-forward                  # → http://localhost:8091
```

Open **http://localhost:8091** and sign in as `admin` or `viewer`.

### On your machine (development mode)

This needs Java 25 and Node 22+, and the cluster install above done once. Development mode uses the **same**
database: `scripts/pgaas-db.sh` reads the Secret `red-skull-db` and port-forwards PGaas's PostgreSQL to `localhost:15432`.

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

make run              # build the UI and the jar, connect to the PGaas database, start on http://localhost:8090
```

Sign in with the same accounts as in the cluster. The dev quick-login lists a seed account only while its dev
password (`admin@dev` or `viewer@dev`) still works. For hot reload, see [development.md](development.md).

## 7. Check that it works

- **Login page:** the Red Skull logo and the sign-in form, plus the dev accounts in development mode.
- **Landing page:** your namespaces in the sidebar and your profile menu at the top right, then `kube-system`, `local-path-storage` and
  `red-skull`, grouped by namespace and application.
- **Click a pod**, then **Logs**: lines stream live. Then **Env**: the variables, with their source.

## Clean up

```bash
make undeploy                       # remove Red Skull from the cluster (its database stays in PGaas)
kind delete cluster --name learn    # remove the whole cluster
```

*Next:* [pods.md](pods.md) for a tour of the console · [troubleshooting.md](troubleshooting.md) if something fails
