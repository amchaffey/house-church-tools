#!/usr/bin/env bash
# Starts Postgres 18 (data on the volume), then the app. On SIGTERM stops the app, then `pg_ctl stop -m fast`.
set -euo pipefail
PGBIN="$(ls -d /usr/lib/postgresql/*/bin | head -1)"
: "${PGDATA:=/data/pgdata}"
mkdir -p "$PGDATA" && chown -R postgres:postgres /data

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  gosu postgres "$PGBIN/initdb" -D "$PGDATA" -U postgres --auth=trust --encoding=UTF8 >/dev/null
fi

# Small machine (512 MB shared with the app): keep Postgres modest. Listens on localhost only.
gosu postgres "$PGBIN/pg_ctl" -D "$PGDATA" -w -t 60 -l /data/postgres.log \
  -o "-c listen_addresses=127.0.0.1 -c unix_socket_directories=/tmp -c shared_buffers=64MB -c max_connections=30 -c work_mem=4MB -c synchronous_commit=on" start

gosu postgres "$PGBIN/psql" -h 127.0.0.1 -U postgres -tAc "select 1 from pg_database where datname='hct'" | grep -q 1 \
  || gosu postgres "$PGBIN/createdb" -h 127.0.0.1 -U postgres hct

cd /app
# Migrations are generated once after the modules are merged (bun run db:generate) and committed in /migrations.
if [ -d migrations ] && ls migrations/*.sql >/dev/null 2>&1; then
  gosu postgres bun run db:migrate
fi

gosu postgres bun run apps/server/src/index.ts &
APP_PID=$!

shutdown() {
  kill -TERM "$APP_PID" 2>/dev/null || true
  wait "$APP_PID" 2>/dev/null || true
  gosu postgres "$PGBIN/pg_ctl" -D "$PGDATA" stop -m fast -t 25 || true
  exit 0
}
trap shutdown TERM INT

wait "$APP_PID"
# App exited by itself: stop Postgres cleanly too.
gosu postgres "$PGBIN/pg_ctl" -D "$PGDATA" stop -m fast -t 25 || true
