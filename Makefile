.PHONY: cluster backend frontend build run image kind-load deploy undeploy clean

IMAGE ?= red-skull:dev
KIND_CLUSTER ?= learn

## Create the local kind cluster (1 control plane + 2 workers)
cluster:
	kind create cluster --name $(KIND_CLUSTER) --config deploy/kind-cluster.yaml

## Local development: run `make backend` and `make frontend` in two terminals, open http://localhost:5173
backend:
	cd backend && ./mvnw spring-boot:run -Dspring-boot.run.profiles=dev

frontend:
	cd frontend && npm install && npm run dev

## Single jar with the UI bundled in: java -jar backend/target/*.jar, open http://localhost:8090
build:
	cd frontend && npm ci && npm run build
	cd backend && ./mvnw -q -DskipTests package

run: build
	java -jar backend/target/red-skull-*.jar --spring.profiles.active=dev

## Run inside the kind cluster
image:
	docker build -t $(IMAGE) .

kind-load: image
	kind load docker-image $(IMAGE) --name $(KIND_CLUSTER)

deploy: kind-load
	kubectl apply -f deploy/red-skull.yaml
	kubectl -n red-skull rollout restart deploy/red-skull
	kubectl -n red-skull rollout status deploy/red-skull
	@echo "Now: kubectl -n red-skull port-forward svc/red-skull 8091:80  ->  http://localhost:8091"

undeploy:
	kubectl delete -f deploy/red-skull.yaml --ignore-not-found

clean:
	rm -rf backend/target frontend/dist
