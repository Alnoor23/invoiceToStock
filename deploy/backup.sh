#!/bin/sh
# Saves the database and the key that protects saved API keys into a new folder under ./backups.
# Runs inside a short-lived container, started with:  docker compose run --rm backup
# (See docker-compose.yml: the connection settings and folders come from there.)
#
# Each backup is a folder named by date and time:
#   database.sql   every table (suppliers, products, stock, invoices, settings, accounts)
#   secret.key     decrypts API keys saved in Settings; without it they must be entered again
#   SHA256SUMS     lets the restore command notice a damaged copy
#
# Settings (environment): BACKUP_DIR (default /backups), DATA_DIR (default /data), BACKUP_KEEP (how many dated
# folders to keep, default 14; 0 keeps all), BACKUP_LABEL (adds a word to the folder name), HOST_UID and HOST_GID
# (who should own the files on the host).
set -eu

backup_dir=${BACKUP_DIR:-/backups}
data_dir=${DATA_DIR:-/data}
keep=${BACKUP_KEEP:-14}
label=${BACKUP_LABEL:-}

stamp=$(date +%Y-%m-%d-%H%M%S)
name=$stamp${label:+-$label}
target=$backup_dir/$name

mkdir -p "$target"
cleanup() {
  status=$?
  if [ "$status" -ne 0 ]; then
    rm -rf "$target"
    echo "Backup failed, nothing was kept." >&2
  fi
}
trap cleanup EXIT

# No owners or privileges: the file restores into any database that has the same user, whatever it is called.
pg_dump --no-owner --no-privileges --file "$target/database.sql"

if [ -f "$data_dir/secret.key" ]; then
  cp "$data_dir/secret.key" "$target/secret.key"
  chmod 600 "$target/secret.key"
else
  echo "No secret.key found (the installation uses APP_SECRET, or no API key was ever saved). Skipping it."
fi

# Only the files, not the folder name, so the folder can be renamed or moved.
(
  cd "$target"
  set -- database.sql
  [ -f secret.key ] && set -- "$@" secret.key
  sha256sum "$@" > SHA256SUMS
)

# Keep the newest few. Only plain dated folders are ever removed, never a labelled one such as before-restore.
if [ "$keep" -gt 0 ]; then
  for folder in "$backup_dir"/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]-[0-9][0-9][0-9][0-9][0-9][0-9]; do
    [ -d "$folder" ] && echo "${folder##*/}"
  done | sort -r | tail -n "+$((keep + 1))" |
    while read -r old; do rm -rf "${backup_dir:?}/$old"; done
fi

# Hand the files to the person who runs Docker, instead of leaving them owned by root.
if [ "${HOST_UID:-0}" != "0" ]; then
  chown -R "${HOST_UID}:${HOST_GID:-$HOST_UID}" "$backup_dir" 2>/dev/null || echo "Could not change who owns the backup files; they are still saved."
fi
chmod 700 "$target"

size=$(du -sh "$target" | cut -f1)
echo "Backup saved: backups/$name ($size)"
echo "Copy that folder somewhere other than this computer, such as a USB drive or cloud storage."
