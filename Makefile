.PHONY: cluster backend frontend build run image kind-load pgaas-token check-token deploy port-forward undeploy clean

# The version in backend/pom.xml (bumped at each release) tags the image, so Red Skull's list and graph show it.
VERSION := $(shell awk '/<artifactId>red-skull<\/artifactId>/{f=1} f && /<version>/{gsub(/.*<version>|<\/version>.*/, ""); print; exit}' backend/pom.xml)
IMAGE ?= red-skull:$(VERSION)
KIND_CLUSTER ?= learn
NS ?= red-skull
LOCAL_PORT ?= 8091
SHELL := /bin/bash

## Create the local kind cluster (1 control plane + 2 workers)
cluster:
	kind create cluster --name $(KIND_CLUSTER) --config deploy/kind-cluster.yaml

## Local development: run `make backend` and `make frontend` in two terminals, open http://localhost:5173
## The backend uses Red Skull's PGaas database from kind (scripts/pgaas-db.sh), so `make deploy` must have run once.
backend:
	source scripts/pgaas-db.sh && cd backend && ./mvnw spring-boot:run -Dspring-boot.run.profiles=dev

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
	@kubectl apply -f deploy/red-skull.yaml >/dev/null
	@printf "PGaas app token for red-skull/dev: "; stty -echo 2>/dev/null; read token; stty echo 2>/dev/null; echo; \
	  test -n "$$token" || { echo "no token given"; exit 1; }; \
	  kubectl -n $(NS) create secret generic red-skull-pgaas-token --from-literal=PGAAS_TOKEN="$$token" \
	    --dry-run=client -o yaml | kubectl apply -f - >/dev/null && echo "secret/red-skull-pgaas-token saved"
	@kubectl -n $(NS) rollout restart deploy/red-skull-pgaas-agent >/dev/null 2>&1 || true

check-token:
	@kubectl -n $(NS) get secret red-skull-pgaas-token >/dev/null 2>&1 || \
	  { echo "No PGaas app token yet: ask a PGaas admin to issue one for red-skull/dev, then run: make pgaas-token"; exit 1; }

deploy: kind-load check-token
	@# The manifest's image is set to $(IMAGE), so a version bump needs no edit there.
	sed 's|image: red-skull:.*|image: $(IMAGE)|' deploy/red-skull.yaml | kubectl apply -f - -f deploy/30-pgaas-agent.yaml
	kubectl -n $(NS) rollout restart deploy/red-skull
	kubectl -n $(NS) rollout status deploy/red-skull-pgaas-agent --timeout=120s
	@# Red Skull waits for the Secret red-skull-db, which pgaas-agent writes once PGaas sends the credentials.
	kubectl -n $(NS) rollout status deploy/red-skull --timeout=300s || \
	  { echo "Still waiting for the database: kubectl -n $(NS) logs deploy/red-skull-pgaas-agent"; exit 1; }
	@echo "Now: make port-forward  ->  http://localhost:$(LOCAL_PORT)"

## Open the cluster's Red Skull on http://localhost:$(LOCAL_PORT) (Ctrl-C to stop)
port-forward:
	kubectl -n $(NS) port-forward svc/red-skull $(LOCAL_PORT):80

## Removes Red Skull from the cluster. Its database stays in PGaas (delete it there if you want the users gone).
undeploy:
	kubectl delete -f deploy/30-pgaas-agent.yaml -f deploy/red-skull.yaml --ignore-not-found

clean:
	rm -rf backend/target frontend/dist
