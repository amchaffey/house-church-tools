#!/usr/bin/env bash
# Starts Postgres 18 (data on the volume), runs migrations as the Postgres superuser, then starts the app as an unprivileged
# OS user and database role (hct_app: NOSUPERUSER NOBYPASSRLS, so row level security applies to the app).
# On SIGTERM stops the app, then `pg_ctl stop -m fast`.
set -euo pipefail
PGBIN="$(ls -d /usr/lib/postgresql/*/bin | head -1)"
: "${PGDATA:=/data/pgdata}"
SOCK=/tmp
mkdir -p "$PGDATA" && chown -R postgres:postgres /data

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  gosu postgres "$PGBIN/initdb" -D "$PGDATA" -U postgres --auth=trust --encoding=UTF8 >/dev/null
fi

# Superuser only over the local socket as the postgres OS user (peer). The app role needs a password, over TCP on localhost.
cat > "$PGDATA/pg_hba.conf" <<'HBA'
local all postgres peer
host  all hct_app 127.0.0.1/32 scram-sha-256
host  all hct_app ::1/128 scram-sha-256
HBA
chown postgres:postgres "$PGDATA/pg_hba.conf"

# Keep the Postgres log bounded (the machine restarts often): over 2 MB on boot, keep only the last 256 KB.
LOG=/data/postgres.log
if [ -f "$LOG" ] && [ "$(stat -c%s "$LOG")" -gt 2097152 ]; then
  tail -c 262144 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

# Small machine (512 MB shared with the app): keep Postgres modest. Listens on localhost only.
gosu postgres "$PGBIN/pg_ctl" -D "$PGDATA" -w -t 60 -l "$LOG" \
  -o "-c listen_addresses=127.0.0.1 -c unix_socket_directories=$SOCK -c shared_buffers=64MB -c max_connections=30 -c work_mem=4MB -c synchronous_commit=on -c log_min_messages=warning" start

gosu postgres "$PGBIN/psql" -h "$SOCK" -U postgres -tAc "select 1 from pg_database where datname='hct'" | grep -q 1 \
  || gosu postgres "$PGBIN/createdb" -h "$SOCK" -U postgres hct

# Password of the app's database role: APP_DB_PASSWORD (fly secret) or generated once and kept on the volume (root only).
if [ -z "${APP_DB_PASSWORD:-}" ]; then
  PWFILE=/data/.app_db_password
  [ -s "$PWFILE" ] || { umask 077; head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$PWFILE"; }
  APP_DB_PASSWORD="$(cat "$PWFILE")"
fi
export APP_DB_PASSWORD

cd /app
# Migrations are committed in /migrations (bun run db:generate). Refuse to start without them: an empty database would run the app on nothing.
if ! ls migrations/*.sql >/dev/null 2>&1; then
  echo "FATAL: no migrations in /app/migrations (run 'bun run db:generate' and commit them)" >&2
  gosu postgres "$PGBIN/pg_ctl" -D "$PGDATA" stop -m fast -t 25 || true
  exit 1
fi
gosu postgres env HOME=/tmp NODE_ENV=production MIGRATE_DATABASE_URL="postgres://postgres@%2Ftmp/hct" bun run db:migrate

ENC_PW="$(bun -e 'console.log(encodeURIComponent(process.env.APP_DB_PASSWORD))')"
export DATABASE_URL="postgres://hct_app:${ENC_PW}@127.0.0.1:5432/hct"
unset APP_DB_PASSWORD
gosu hctapp env HOME=/tmp bun run apps/server/src/index.ts &
APP_PID=$!

shutdown() {
  kill -TERM "$APP_PID" 2>/dev/null || true
  wait "$APP_PID" 2>/dev/null || true
  gosu postgres "$PGBIN/pg_ctl" -D "$PGDATA" stop -m fast -t 25 || true
  exit 0
}
trap shutdown TERM INT

wait "$APP_PID" || true
# App exited by itself: stop Postgres cleanly too.
gosu postgres "$PGBIN/pg_ctl" -D "$PGDATA" stop -m fast -t 25 || true
