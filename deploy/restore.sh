#!/bin/sh
# Puts a backup made by backup.sh back, replacing everything in the database.
# Runs inside a short-lived container. Stop the app first:
#   docker compose stop app
#   docker compose run --rm -e FROM=latest restore        (or FROM=2026-01-31-094500)
#   docker compose start app
#
# A fresh backup of the current state is saved first (named ...-before-restore), so a wrong restore can be undone.
set -eu

backup_dir=${BACKUP_DIR:-/backups}
data_dir=${DATA_DIR:-/data}
from=${FROM:-}

# Names of the plain dated backups, newest first (labelled ones such as before-restore are left out).
list_backups() {
  for folder in "$backup_dir"/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]*; do
    [ -d "$folder" ] && echo "${folder##*/}"
  done | sort -r
}

if [ -z "$from" ]; then
  echo "Say which backup to restore, for example:  docker compose run --rm -e FROM=latest restore" >&2
  echo "Available backups:" >&2
  list_backups | sed 's/^/  /' >&2
  exit 1
fi

if [ "$from" = "latest" ]; then
  from=$(list_backups | grep -v -- '-before-restore$' | head -n 1 || true)
  if [ -z "$from" ]; then
    echo "There are no backups in the backups folder." >&2
    exit 1
  fi
fi

# A folder name only: no slashes or dots that could lead somewhere else.
case "$from" in
  *[!A-Za-z0-9-]*)
    echo "FROM must be the name of a folder inside backups, such as 2026-01-31-094500." >&2
    exit 1
    ;;
esac

source_dir=$backup_dir/$from
if [ ! -f "$source_dir/database.sql" ]; then
  echo "Cannot find backups/$from/database.sql." >&2
  exit 1
fi

if [ -f "$source_dir/SHA256SUMS" ]; then
  if ! (cd "$source_dir" && sha256sum -c SHA256SUMS >/dev/null 2>&1); then
    echo "backups/$from is damaged (its checksums do not match). Nothing was changed." >&2
    exit 1
  fi
fi

# The app keeps connections open while it runs; replacing tables underneath it would end badly.
others=$(psql -tAc "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()")
if [ "$others" != "0" ]; then
  echo "The app is still connected to the database. Stop it first:  docker compose stop app" >&2
  exit 1
fi

echo "Saving the current state first..."
BACKUP_LABEL=before-restore BACKUP_KEEP=0 sh "$(dirname "$0")/backup.sh" >/dev/null

echo "Restoring backups/$from ..."
# One transaction: either everything comes back or nothing changes. Dropping the schema first also removes tables
# the backup does not know about, which happens when restoring a copy made before an update.
{
  printf 'DROP SCHEMA IF EXISTS public CASCADE;\nCREATE SCHEMA public;\n'
  cat "$source_dir/database.sql"
} | PGOPTIONS='-c client_min_messages=warning' psql --quiet --set ON_ERROR_STOP=1 --single-transaction --output /dev/null

if [ -f "$source_dir/secret.key" ]; then
  cp "$source_dir/secret.key" "$data_dir/secret.key"
  chmod 600 "$data_dir/secret.key"
  # The app runs as the "node" user (id 1000) and has to be able to read the key.
  chown 1000:1000 "$data_dir/secret.key"
fi

echo "Done. Start the app again:  docker compose start app"
