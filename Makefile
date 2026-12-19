.PHONY: cluster metrics-server backend frontend build run image kind-load pgaas-token check-token heimdall-secret deploy port-forward undeploy clean

# The version in backend/pom.xml (bumped at each release) tags the image, so Red Skull's list and graph show it.
VERSION := $(shell awk '/<artifactId>red-skull<\/artifactId>/{f=1} f && /<version>/{gsub(/.*<version>|<\/version>.*/, ""); print; exit}' backend/pom.xml)
IMAGE ?= red-skull:$(VERSION)
KIND_CLUSTER ?= learn
# ENV picks the environment (default dev): namespace infra-$(ENV), shared with PGaas; manifests deploy/overlays/$(ENV)/.
# One Red Skull per cluster is enough: it watches every namespace.
ENV ?= dev
NS := infra-$(ENV)
OVERLAY := deploy/overlays/$(ENV)
# Stop early on an environment without an overlay (Red Skull is one per cluster: dev only).
ifeq ($(wildcard $(OVERLAY)/kustomization.yaml),)
$(error No overlay for ENV=$(ENV): see deploy/overlays/)
endif
LOCAL_PORT ?= 8091
SHELL := /bin/bash

## Create the local kind cluster (1 control plane + 2 workers)
cluster:
	kind create cluster --name $(KIND_CLUSTER) --config deploy/kind-cluster.yaml
	$(MAKE) metrics-server

## kubectl top nodes / pods, from metrics-server (deploy/metrics-server/: the release manifest + one kind flag)
metrics-server:
	kubectl apply -k deploy/metrics-server
	kubectl -n kube-system rollout status deploy/metrics-server --timeout=120s

## Local development: run `make backend` and `make frontend` in two terminals, open http://localhost:5173
## The backend uses Red Skull's PGaas database from kind (scripts/pgaas-db.sh), so `make deploy` must have run once.
## "Sign in with Heimdall" works locally too when kind has the client secret (make heimdall-secret) and Heimdall's
## port-forward (8196) runs; the same dev admin and viewer as in kind, by their Heimdall id.
HEIMDALL_SECRET = $$(kubectl -n $(NS) get secret red-skull-heimdall -o jsonpath='{.data.REDSKULL_HEIMDALL_CLIENT_SECRET}' 2>/dev/null | base64 -d 2>/dev/null)
HEIMDALL_ENV    = REDSKULL_HEIMDALL_CLIENT_SECRET="$(HEIMDALL_SECRET)" \
                  REDSKULL_HEIMDALL_ADMINS=d2e88d69-8c14-4b96-957a-c94d840352c0 REDSKULL_HEIMDALL_VIEWERS=a0b7e4d5-2335-4c35-b15c-18c3fea6a62c

backend:
	source scripts/pgaas-db.sh && cd backend && $(HEIMDALL_ENV) ./mvnw spring-boot:run -Dspring-boot.run.profiles=dev

frontend:
	cd frontend && npm install && npm run dev

## Single jar with the UI bundled in: java -jar backend/target/*.jar, open http://localhost:8090
build:
	cd frontend && npm ci && npm run build
	cd backend && ./mvnw -q -DskipTests package

run: build
	source scripts/pgaas-db.sh && java -jar backend/target/red-skull-*.jar --spring.profiles.active=dev

## Run inside the kind cluster
image:
	docker build -t $(IMAGE) .

kind-load: image
	kind load docker-image $(IMAGE) --name $(KIND_CLUSTER)

## The token from PGaas → Registry → red-skull/dev → issue token. pgaas-agent uses it to ask for the database.
pgaas-token:
	@kubectl apply -f $(OVERLAY)/namespace.yaml >/dev/null
	@printf "PGaas app token for red-skull/$(ENV): "; stty -echo 2>/dev/null; read token; stty echo 2>/dev/null; echo; \
	  test -n "$$token" || { echo "no token given"; exit 1; }; \
	  kubectl -n $(NS) create secret generic red-skull-pgaas-token --from-literal=PGAAS_TOKEN="$$token" \
	    --dry-run=client -o yaml | kubectl apply -f - >/dev/null && echo "secret/red-skull-pgaas-token saved"
	@kubectl -n $(NS) rollout restart deploy/red-skull >/dev/null 2>&1 || true

## The client secret Heimdall showed once when the app "red-skull" was registered (Heimdall → My apps).
heimdall-secret:
	@kubectl apply -f $(OVERLAY)/namespace.yaml >/dev/null
	@printf "Heimdall client secret for red-skull: "; stty -echo 2>/dev/null; read secret; stty echo 2>/dev/null; echo; \
	  test -n "$$secret" || { echo "no secret given"; exit 1; }; \
	  kubectl -n $(NS) create secret generic red-skull-heimdall --from-literal=REDSKULL_HEIMDALL_CLIENT_SECRET="$$secret" \
	    --dry-run=client -o yaml | kubectl apply -f - >/dev/null && echo "secret/red-skull-heimdall saved"
	@kubectl -n $(NS) rollout restart deploy/red-skull >/dev/null 2>&1 || true

check-token:
	@kubectl -n $(NS) get secret red-skull-pgaas-token >/dev/null 2>&1 || \
	  { echo "No PGaas app token yet: ask a PGaas admin to issue one for red-skull/$(ENV), then run: make pgaas-token"; exit 1; }

deploy: kind-load check-token
	@# The manifest's image is set to $(IMAGE), so a version bump needs no edit there.
	@# pgaas-agent used to be a Deployment of its own, with its own ServiceAccount; it is a sidecar in Red Skull's pod
	@# now (running as red-skull), so the old ones go.
	@kubectl -n $(NS) delete deploy/red-skull-pgaas-agent serviceaccount/red-skull-pgaas-agent --ignore-not-found >/dev/null
	kubectl kustomize $(OVERLAY) | sed 's|image: red-skull:.*|image: $(IMAGE)|' | kubectl apply -f -
	kubectl -n $(NS) rollout restart deploy/red-skull
	@# Red Skull waits for the Secret red-skull-db, which pgaas-agent writes once PGaas sends the credentials.
	kubectl -n $(NS) rollout status deploy/red-skull --timeout=300s || \
	  { echo "Still waiting for the database: kubectl -n $(NS) logs deploy/red-skull -c pgaas-agent"; exit 1; }
	@echo "Now: make port-forward ENV=$(ENV)  ->  http://localhost:$(LOCAL_PORT)"

## Open the cluster's Red Skull on http://localhost:$(LOCAL_PORT) (Ctrl-C to stop)
port-forward:
	kubectl -n $(NS) port-forward svc/red-skull $(LOCAL_PORT):80

## Removes Red Skull from the cluster: its objects, cluster role and Secrets. The shared namespace stays, and so does
## its database in PGaas (delete it there if you want the users gone).
undeploy:
	kubectl -n $(NS) delete -k deploy/base --ignore-not-found
	kubectl -n $(NS) delete secret/red-skull-pgaas-token secret/red-skull-db --ignore-not-found

clean:
	rm -rf backend/target frontend/dist
