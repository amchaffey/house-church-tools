#!/usr/bin/env bash
# Local Postgres for development. Usage: scripts/dev-db.sh [database-name]  (default: hct)
# Initialises /home/user/pgdata on first run (trust auth, user postgres, port 5432),
# starts the cluster if it is not running, and creates the database if missing.
set -euo pipefail
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
PGDATA="${PGDATA:-/home/user/pgdata}"
PGPORT="${PGPORT:-5432}"
DB="${1:-hct}"

if [ ! -s "$PGDATA/PG_VERSION" ]; then
  echo "Initialising cluster in $PGDATA"
  mkdir -p "$PGDATA"
  # postgres refuses to run as root: run as the 'postgres' OS user when we are root
  if [ "$(id -u)" = "0" ]; then
    id postgres >/dev/null 2>&1 || useradd -m postgres
    chown -R postgres "$PGDATA"
    su postgres -c "$PGBIN/initdb -D $PGDATA -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8" >/dev/null
  else
    "$PGBIN/initdb" -D "$PGDATA" -U postgres --auth=trust --encoding=UTF8 --locale=C.UTF-8 >/dev/null
  fi
fi

run() { if [ "$(id -u)" = "0" ]; then su postgres -c "$*"; else bash -c "$*"; fi; }

if ! "$PGBIN/pg_isready" -q -h localhost -p "$PGPORT"; then
  echo "Starting Postgres on :$PGPORT"
  run "$PGBIN/pg_ctl -D $PGDATA -o '-p $PGPORT -c listen_addresses=localhost -c unix_socket_directories=/tmp' -l $PGDATA/server.log -w start" >/dev/null
fi

if ! "$PGBIN/psql" -h localhost -p "$PGPORT" -U postgres -tAc "select 1 from pg_database where datname='$DB'" | grep -q 1; then
  "$PGBIN/createdb" -h localhost -p "$PGPORT" -U postgres "$DB"
  echo "Created database $DB"
fi
echo "Ready: postgres://postgres@localhost:$PGPORT/$DB"
