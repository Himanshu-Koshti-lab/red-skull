# Use Red Skull's PGaas database (red-skull-dev-host-request-db) from your machine.
#
#   source scripts/pgaas-db.sh       (`make backend` and `make run` do this for you)
#
# Reads the Secret "red-skull-db" that pgaas-agent wrote in the kind cluster, makes sure PGaas's PostgreSQL is
# reachable on localhost:$PGAAS_LOCAL_PORT (a kubectl port-forward, started if needed), and exports
# SPRING_DATASOURCE_* for the app. The password is never printed or written to disk.
#
# Needs: kubectl pointing at the kind cluster, with Red Skull deployed once (`make deploy`). The local run and
# the in-cluster Red Skull then share the same users and login history.

PGAAS_LOCAL_PORT="${PGAAS_LOCAL_PORT:-15432}"
# Red Skull and PGaas share one namespace per environment (infra-dev, ...).
REDSKULL_NS="${REDSKULL_NS:-infra-dev}"
PGAAS_PF_PID_FILE="${PGAAS_PF_PID_FILE:-$(pwd)/backend/target/pgaas-port-forward.pid}"

_pgaas_fail() { echo "pgaas-db: $*" >&2; return 1; }

_pgaas_port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$PGAAS_LOCAL_PORT") 2>/dev/null; }

pgaas_db_env() {
  command -v kubectl >/dev/null || { _pgaas_fail "kubectl not found"; return 1; }
  local value
  value=$(kubectl -n "$REDSKULL_NS" get secret red-skull-db -o jsonpath='{.data.PGDATABASE}' 2>/dev/null)
  if [ -z "$value" ]; then
    _pgaas_fail "no Secret red-skull-db in the cluster yet. Run 'make deploy' once (it gets the database from PGaas),
           or check: kubectl -n $REDSKULL_NS logs deploy/red-skull -c pgaas-agent"
    return 1
  fi
  _pgaas_get() { kubectl -n "$REDSKULL_NS" get secret red-skull-db -o jsonpath="{.data.$1}" | base64 -d; }

  # Reuse a port-forward that is already there (other apps' scripts use the same port), else start one.
  if ! _pgaas_port_open; then
    mkdir -p "$(dirname "$PGAAS_PF_PID_FILE")"
    kubectl -n "$REDSKULL_NS" port-forward svc/postgres "$PGAAS_LOCAL_PORT:5432" >/dev/null 2>&1 &
    echo $! > "$PGAAS_PF_PID_FILE"
    for _ in $(seq 1 30); do _pgaas_port_open && break; sleep 0.3; done
    _pgaas_port_open || { _pgaas_fail "could not reach PGaas PostgreSQL on localhost:$PGAAS_LOCAL_PORT"; return 1; }
  fi

  local database; database=$(_pgaas_get PGDATABASE)
  export SPRING_DATASOURCE_URL="jdbc:postgresql://localhost:$PGAAS_LOCAL_PORT/$database"
  export SPRING_DATASOURCE_USERNAME; SPRING_DATASOURCE_USERNAME=$(_pgaas_get PGUSER)
  export SPRING_DATASOURCE_PASSWORD; SPRING_DATASOURCE_PASSWORD=$(_pgaas_get PGPASSWORD)
  echo "🐘 Database: $database from PGaas (localhost:$PGAAS_LOCAL_PORT)"
}

# Stops the port-forward, but only if this script started it.
pgaas_db_stop() {
  [ -f "$PGAAS_PF_PID_FILE" ] && kill "$(cat "$PGAAS_PF_PID_FILE")" 2>/dev/null
  rm -f "$PGAAS_PF_PID_FILE"
}

pgaas_db_env || return 1 2>/dev/null || exit 1
