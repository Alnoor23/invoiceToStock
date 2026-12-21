#!/bin/bash
# Checks what the installers write and run, without needing Docker: a stand-in "docker" records its calls, and a tiny
# web server answers the health check. Runs install.sh, and install.ps1 as well when PowerShell (pwsh) is available.
#
#   bash deploy/test/installers.sh
#
# The real thing, with Docker and the real image, is tested in CI (see .github/workflows/ci.yml).
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
work=$(mktemp -d)
server_pid=
cleanup() {
  [ -z "$server_pid" ] || kill "$server_pid" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT

failures=0
pass() { printf '  ok   %s\n' "$1"; }
fail() { printf '  FAIL %s\n' "$1"; failures=$((failures + 1)); }
check() { # check <description> <command...>
  local description=$1
  shift
  if "$@" >/dev/null 2>&1; then pass "$description"; else fail "$description"; fi
}
contains() { grep -q -- "$2" "$1"; }
lacks() { ! grep -q -- "$2" "$1"; }

# ---- A stand-in for docker ----------------------------------------------------------------------------------------
mkdir -p "$work/bin" "$work/web/api"
echo ok >"$work/web/api/health"
cat >"$work/bin/docker" <<'STUB'
#!/bin/sh
echo "docker $*" >>"$STUB_LOG"
case "$*" in
  "compose ps --status running --services") [ -f "$STUB_LOG.running" ] && echo db; exit 0 ;;
  "compose logs app") printf 'noise\n FIRST-RUN SETUP\n\n     ABCD-EF23-GH45\n\n'; exit 0 ;;
  *) exit 0 ;;
esac
STUB
chmod +x "$work/bin/docker"

port=$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1]); s.close()')
(cd "$work/web" && exec python3 -m http.server "$port" --bind 127.0.0.1 >/dev/null 2>&1) &
server_pid=$!
sleep 1

export STUB_LOG="$work/calls.log"
export PATH="$work/bin:$PATH"

# Each installer gets the same scenarios. $1 = name, the rest = the command that runs it.
scenarios() {
  local name=$1 lan_flag=$2 domain_flag=$3 port_flag=$4 version_flag=$5 nostart_flag=$6
  shift 6
  local run=("$@")
  local dir="$work/$name/install"

  echo "$name: fresh install"
  : >"$STUB_LOG"
  rm -f "$STUB_LOG.running"
  ITS_SOURCE="$root" ITS_DIR="$dir" "${run[@]}" "$port_flag" "$port" >"$work/$name.out" 2>&1 || true
  check "prints the setup code" contains "$work/$name.out" 'ABCD-EF23-GH45'
  check "prints the address" contains "$work/$name.out" "http://localhost:$port"
  check "writes the compose file and scripts" test -f "$dir/docker-compose.yml" -a -f "$dir/deploy/Caddyfile" -a -f "$dir/deploy/backup.sh" -a -f "$dir/deploy/restore.sh"
  check "generates a long database password" grep -Eq '^POSTGRES_PASSWORD=[a-f0-9]{48}$' "$dir/.env"
  check "binds to this computer only" contains "$dir/.env" '^BIND_ADDRESS=127.0.0.1'
  check "uses the chosen port" contains "$dir/.env" "^APP_PORT=$port\$"
  check "pulls, starts and reads the log" bash -c "grep -q 'compose pull' '$STUB_LOG' && grep -q 'compose up -d' '$STUB_LOG' && grep -q 'compose logs app' '$STUB_LOG'"
  check "no backup on a first install" lacks "$STUB_LOG" 'run --rm backup'
  local password
  password=$(grep '^POSTGRES_PASSWORD=' "$dir/.env")

  echo "$name: update with phones allowed"
  : >"$STUB_LOG"
  touch "$STUB_LOG.running"
  ITS_SOURCE="$root" ITS_DIR="$dir" "${run[@]}" "$lan_flag" >"$work/$name.out" 2>&1 || true
  check "keeps the password" contains "$dir/.env" "^$password\$"
  check "makes a backup before updating" contains "$STUB_LOG" 'compose run --rm -T backup'
  check "opens the app to the network" contains "$dir/.env" '^BIND_ADDRESS=0.0.0.0'
  check "warns about plain http" contains "$work/$name.out" 'plain-http'
  echo "$name: update with no options keeps that setting"
  ITS_SOURCE="$root" ITS_DIR="$dir" "${run[@]}" >"$work/$name.out" 2>&1 || true
  check "still open to the network" contains "$dir/.env" '^BIND_ADDRESS=0.0.0.0'
  check "still shows the warning" contains "$work/$name.out" 'plain-http'

  echo "$name: HTTPS with a domain"
  ITS_SOURCE="$root" ITS_DIR="$dir" "${run[@]}" "$domain_flag" stock.example.com "$version_flag" 1.2.3 >"$work/$name.out" 2>&1 || true
  check "turns the https profile on" contains "$dir/.env" '^COMPOSE_PROFILES=https'
  check "sets the public address" contains "$dir/.env" '^PUBLIC_URL=https://stock.example.com'
  check "trusts the proxy" contains "$dir/.env" '^TRUST_PROXY=true'
  check "keeps the app private behind it" contains "$dir/.env" '^BIND_ADDRESS=127.0.0.1'
  check "uses the requested version" contains "$dir/.env" ':1.2.3$'
  check "prints the https address" contains "$work/$name.out" 'https://stock.example.com'

  echo "$name: refuses bad input"
  ITS_SOURCE="$root" ITS_DIR="$work/$name/other" "${run[@]}" "$domain_flag" 'https://x.com' >"$work/$name.out" 2>&1 || true
  check "a domain with a scheme" contains "$work/$name.out" 'not a valid domain'
  ITS_SOURCE="$root" ITS_DIR="$work/$name/other" "${run[@]}" "$lan_flag" "$domain_flag" a.b >"$work/$name.out" 2>&1 || true
  check "phones and a domain together" contains "$work/$name.out" 'Choose one'
  ITS_SOURCE="$root" ITS_DIR="$work/$name/other" "${run[@]}" "$port_flag" 99999 >"$work/$name.out" 2>&1 || true
  check "a port that does not exist" contains "$work/$name.out" 'not a port number'
  : >"$STUB_LOG"
  ITS_SOURCE="$root" ITS_DIR="$work/$name/other" "${run[@]}" "$nostart_flag" >"$work/$name.out" 2>&1 || true
  check "sets up without starting: settings are written" test -f "$work/$name/other/.env"
  check "sets up without starting: nothing is started" lacks "$STUB_LOG" 'compose up'
  check "sets up without starting: says how to start" contains "$work/$name.out" 'docker compose up -d\|Everything is set up'
}

echo "install.sh"
scenarios sh --lan --domain --port --version --no-start sh "$root/install.sh"

if command -v pwsh >/dev/null 2>&1; then
  echo "install.ps1"
  # PowerShell on Linux has no Windows folders; the installer uses $HOME, which exists everywhere.
  scenarios ps -Lan -Domain -Port -Version -NoStart pwsh -NoProfile -File "$root/install.ps1"
else
  echo "install.ps1: skipped (PowerShell is not installed here; CI runs it)"
fi

echo
if [ "$failures" -eq 0 ]; then echo "All installer checks passed."; else echo "$failures installer check(s) failed."; exit 1; fi
