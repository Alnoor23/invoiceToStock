#!/bin/sh
# Invoice to Stock: installer for Linux and macOS. It needs Docker (with Compose) and nothing else.
#
#   curl -fsSL https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.sh | sh
#
# Add options after "sh -s --", for example:
#   curl -fsSL .../install.sh | sh -s -- --lan                       phones on the same wifi can connect
#   curl -fsSL .../install.sh | sh -s -- --domain stock.example.com  public address with automatic HTTPS
#
# Options:
#   --lan               let phones and other computers on the same network connect (plain http, home or shop network only)
#   --domain NAME       serve https://NAME with a certificate that renews by itself (NAME must already point here)
#   --dir FOLDER        where to keep the files (default: ~/invoice-to-stock)
#   --port NUMBER       the port to open in the browser (default: 3000)
#   --version TAG       install a specific release instead of the latest
#   --no-start          set everything up but do not start it
#   --help              show this text
#
# Running it again updates the installation and keeps your data and settings. It is safe to run as often as you like.
# Everything it does is visible below: it writes a few files into one folder and runs "docker compose" there.

# The whole script is inside one function that runs on the last line, so a download that stops halfway runs nothing.
main() {
  set -eu

  repo=${ITS_REPO:-YOUR_USERNAME/invoice-to-stock}
  ref=${ITS_REF:-main}
  image=${ITS_IMAGE:-}
  dir=${ITS_DIR:-$HOME/invoice-to-stock}
  version=${ITS_VERSION:-latest}
  source_dir=${ITS_SOURCE:-}
  domain=
  port_option=
  lan=0
  start=1
  lan_mode=0

  # ---- Output helpers ----------------------------------------------------------------------------------------------
  if [ -t 1 ] && [ -z "${NO_COLOR:-}" ]; then
    bold=$(printf '\033[1m'); green=$(printf '\033[32m'); yellow=$(printf '\033[33m'); red=$(printf '\033[31m'); reset=$(printf '\033[0m')
  else
    bold=; green=; yellow=; red=; reset=
  fi
  say() { printf '%s\n' "$*"; }
  step() { printf '%s==>%s %s\n' "$bold" "$reset" "$*"; }
  ok() { printf '%s✓%s %s\n' "$green" "$reset" "$*"; }
  warn() { printf '%s!%s %s\n' "$yellow" "$reset" "$*" >&2; }
  die() {
    printf '%sError:%s %s\n' "$red" "$reset" "$*" >&2
    exit 1
  }

  usage() {
    cat <<'USAGE'
Invoice to Stock installer (Linux and macOS). Needs Docker with Compose.

  curl -fsSL https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.sh | sh
  curl -fsSL .../install.sh | sh -s -- --lan

Options:
  --lan             let phones and other computers on the same network connect (plain http; trusted networks only)
  --domain NAME     serve https://NAME with a certificate that renews by itself (NAME must already point here)
  --dir FOLDER      where to keep the files (default: ~/invoice-to-stock)
  --port NUMBER     the port to open in the browser (default: 3000)
  --version TAG     install a specific release instead of the latest
  --no-start        set everything up but do not start it
  --help            show this text

Running it again updates the installation and keeps your data and settings.
USAGE
  }

  # ---- Options -----------------------------------------------------------------------------------------------------
  while [ $# -gt 0 ]; do
    case $1 in
      --lan) lan=1 ;;
      --domain)
        [ $# -ge 2 ] || die "--domain needs a name, for example --domain stock.example.com"
        domain=$2
        shift
        ;;
      --dir)
        [ $# -ge 2 ] || die "--dir needs a folder"
        dir=$2
        shift
        ;;
      --port)
        [ $# -ge 2 ] || die "--port needs a number, for example --port 8080"
        port_option=$2
        shift
        ;;
      --version)
        [ $# -ge 2 ] || die "--version needs a release, for example --version 1.0.0"
        version=$2
        shift
        ;;
      --no-start) start=0 ;;
      -h | --help)
        usage
        return 0
        ;;
      *) die "Unknown option: $1 (see --help)" ;;
    esac
    shift
  done

  if [ -n "$domain" ]; then
    [ "$lan" = 0 ] || die "Choose one: --lan (a private network) or --domain (the internet)."
    case $domain in
      *.*) ;;
      *) die "--domain needs a full name like stock.example.com" ;;
    esac
    case $domain in
      *[!A-Za-z0-9.-]* | .* | *. | -*) die "'$domain' is not a valid domain name. Use only the name, without https:// or a path." ;;
    esac
  fi
  if [ -n "$port_option" ]; then
    case $port_option in
      *[!0-9]* | '') die "'$port_option' is not a port number." ;;
    esac
    { [ "$port_option" -ge 1 ] && [ "$port_option" -le 65535 ]; } || die "'$port_option' is not a port number (1 to 65535)."
  fi
  case $version in
    *[!A-Za-z0-9._-]* | '') die "'$version' is not a valid version." ;;
  esac
  [ "$version" = latest ] || ref=v${version#v}
  [ -n "$image" ] || image=ghcr.io/$(printf '%s' "$repo" | tr '[:upper:]' '[:lower:]'):${version#v}

  # ---- Checks ------------------------------------------------------------------------------------------------------
  step "Checking Docker"
  if ! command -v docker >/dev/null 2>&1; then
    say "Docker is not installed. Install it first, then run this command again:"
    case $(uname -s) in
      Darwin) say "  macOS: Docker Desktop, from https://www.docker.com/products/docker-desktop/" ;;
      *) say "  Linux: Docker Engine, from https://docs.docker.com/engine/install/" ;;
    esac
    exit 1
  fi
  docker compose version >/dev/null 2>&1 || die "Docker is installed but not its Compose plugin. See https://docs.docker.com/compose/install/"
  if ! docker info >/dev/null 2>&1; then
    case $(uname -s) in
      Darwin) die "Docker is not running. Open Docker Desktop, wait until it says it is running, then try again." ;;
      *) die "Cannot talk to Docker. Is it running? If you see 'permission denied', run this command with sudo, or add yourself to the docker group." ;;
    esac
  fi
  ok "Docker is ready"

  # ---- Files -------------------------------------------------------------------------------------------------------
  step "Setting up $dir"
  mkdir -p "$dir/deploy" "$dir/backups"
  chmod 700 "$dir/backups"

  # Use the files next to this script when run from a copy of the project; otherwise download them.
  if [ -z "$source_dir" ]; then
    here=$(dirname -- "$0")
    if [ -f "$here/docker-compose.yml" ] && [ -f "$here/deploy/Caddyfile" ] && [ -f "$here/deploy/backup.sh" ]; then
      source_dir=$here
    fi
  fi

  fetch() { # fetch <path in the project>
    target=$dir/$1
    tmp=$target.part
    if [ -n "$source_dir" ]; then
      cp "$source_dir/$1" "$tmp"
    elif command -v curl >/dev/null 2>&1; then
      curl -fsSL "https://raw.githubusercontent.com/$repo/$ref/$1" -o "$tmp" || {
        rm -f "$tmp"
        die "Could not download $1 from GitHub (is '$repo' at '$ref' correct, and are you online?)"
      }
    elif command -v wget >/dev/null 2>&1; then
      wget -qO "$tmp" "https://raw.githubusercontent.com/$repo/$ref/$1" || {
        rm -f "$tmp"
        die "Could not download $1 from GitHub (is '$repo' at '$ref' correct, and are you online?)"
      }
    else
      die "Neither curl nor wget is available to download files."
    fi
    mv "$tmp" "$target"
  }
  for file in docker-compose.yml deploy/Caddyfile deploy/backup.sh deploy/restore.sh; do fetch "$file"; done
  chmod +x "$dir/deploy/backup.sh" "$dir/deploy/restore.sh"
  ok "Files are in place"

  # ---- Settings (.env) ---------------------------------------------------------------------------------------------
  env_file=$dir/.env

  # Sets KEY=value in the .env file, adding the line when it is missing. Everything else in the file is kept.
  set_env() {
    tmp=$env_file.part
    awk -v key="$1" -v value="$2" '
      BEGIN { FS = "="; done = 0 }
      $1 == key { print key "=" value; done = 1; next }
      { print }
      END { if (!done) print key "=" value }
    ' "$env_file" >"$tmp"
    cat "$tmp" >"$env_file"
    rm -f "$tmp"
  }
  get_env() { sed -n "s/^$1=//p" "$env_file" | tail -n 1; }

  random_password() {
    if command -v openssl >/dev/null 2>&1; then
      openssl rand -hex 24
    else
      LC_ALL=C tr -dc 'a-f0-9' </dev/urandom | head -c 48
    fi
  }

  fresh=0
  if [ ! -f "$env_file" ]; then
    fresh=1
    (
      umask 077
      cat >"$env_file" <<ENV
# Settings for Invoice to Stock, created by install.sh. You can edit this file; then run "docker compose up -d" here.
# Every available setting is explained in docs/self-hosting.md.
POSTGRES_PASSWORD=$(random_password)
ENV
    )
    ok "Created a private settings file with a generated database password"
  else
    ok "Keeping your existing settings"
  fi
  chmod 600 "$env_file"

  set_env APP_IMAGE "$image"
  # Lets the backup command give the files to you instead of root (Docker on Linux and macOS).
  set_env HOST_UID "$(id -u)"
  set_env HOST_GID "$(id -g)"

  lan_ip() {
    ip=
    if command -v ip >/dev/null 2>&1; then
      ip=$(ip route get 1.1.1.1 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit } }')
    fi
    if [ -z "$ip" ] && command -v ipconfig >/dev/null 2>&1; then
      ip=$(ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null || true)
    fi
    if [ -z "$ip" ] && command -v hostname >/dev/null 2>&1; then
      ip=$(hostname -I 2>/dev/null | awk '{ print $1 }' || true)
    fi
    printf '%s' "$ip"
  }

  [ -z "$port_option" ] || set_env APP_PORT "$port_option"

  if [ -n "$domain" ]; then
    set_env BIND_ADDRESS 127.0.0.1
    set_env SITE_ADDRESS "$domain"
    set_env PUBLIC_URL "https://$domain"
    set_env TRUST_PROXY true
    set_env COMPOSE_PROFILES https
    set_env LAN_URL ""
    ok "HTTPS is on for $domain"
  elif [ "$lan" = 1 ]; then
    set_env BIND_ADDRESS 0.0.0.0
    set_env COMPOSE_PROFILES ""
    set_env PUBLIC_URL ""
    set_env TRUST_PROXY false
    ip=$(lan_ip)
    if [ -n "$ip" ]; then
      lan_port=$(get_env APP_PORT)
      set_env LAN_URL "http://$ip:${lan_port:-3000}"
    else
      set_env LAN_URL ""
      warn "Could not work out this computer's address on the network. Phones can still connect; Settings shows what to type."
    fi
    ok "Phones and computers on the same network can connect"
  elif [ "$fresh" = 1 ]; then
    set_env BIND_ADDRESS 127.0.0.1
  fi

  # What the settings say now (also right when this is an update that was given no options).
  port=$(get_env APP_PORT)
  port=${port:-3000}
  domain=
  case ",$(get_env COMPOSE_PROFILES)," in
    *,https,*) domain=$(get_env SITE_ADDRESS) ;;
  esac
  lan_address=
  if [ -z "$domain" ] && [ "$(get_env BIND_ADDRESS)" = 0.0.0.0 ]; then
    lan_address=$(get_env LAN_URL)
    lan_mode=1
  fi

  [ "$start" = 1 ] || {
    say ""
    say "Everything is set up in $dir. Start it with:  cd $dir && docker compose up -d"
    return 0
  }

  # ---- Start -------------------------------------------------------------------------------------------------------
  cd "$dir"

  # An update replaces the app, so save the data first. It can fail on a very first install, where there is nothing yet.
  if docker compose ps --status running --services 2>/dev/null | grep -qx db; then
    step "Saving a backup before updating"
    docker compose run --rm -T backup || warn "The backup did not work. Your data is untouched; continuing with the update."
  fi

  if [ -z "${ITS_NO_PULL:-}" ]; then
    step "Downloading the app (a minute or two the first time)"
    docker compose pull --quiet || die "Could not download the app image $image. Check your internet connection. If the project was just published, make sure its package is public."
  fi

  step "Starting"
  docker compose up -d --remove-orphans

  step "Waiting for it to be ready"
  probe() {
    if command -v curl >/dev/null 2>&1; then
      curl -fsS -o /dev/null --max-time 3 "http://127.0.0.1:$port/api/health" 2>/dev/null
    elif command -v wget >/dev/null 2>&1; then
      wget -q -O /dev/null -T 3 "http://127.0.0.1:$port/api/health" 2>/dev/null
    else
      docker compose exec -T app node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" 2>/dev/null
    fi
  }
  tries=0
  until probe; do
    tries=$((tries + 1))
    if [ "$tries" -ge 60 ]; then
      docker compose logs --tail 30 app >&2 || true
      die "The app did not start within two minutes. The last log lines are above; 'docker compose logs app' shows more."
    fi
    sleep 2
  done
  ok "It is running"

  # The first-run code is printed in the app's log, and only exists until the first account is created.
  code=
  tries=0
  while [ -z "$code" ] && [ "$tries" -lt 5 ]; do
    code=$(docker compose logs app 2>/dev/null | grep -Eo '[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}' | tail -n 1 || true)
    [ -n "$code" ] || sleep 1
    tries=$((tries + 1))
  done

  # ---- Result ------------------------------------------------------------------------------------------------------
  say ""
  say "${bold}Invoice to Stock is ready.${reset}"
  say ""
  if [ -n "$domain" ]; then
    say "  Open:   https://$domain"
    say "          (the first visit can take a minute while the certificate is issued)"
  else
    say "  Open:   http://localhost:$port"
    if [ -n "$lan_address" ]; then
      say "  Phones: $lan_address  (same wifi; Settings > Connect your phone shows a QR code)"
    elif [ "$lan_mode" = 1 ]; then
      say "  Phones: Settings > Connect your phone shows the address to type"
    fi
  fi
  if [ -n "$code" ]; then
    say "  Setup code: ${bold}$code${reset}  (asked once, on the first visit, to create your account)"
  else
    say "  Sign in with your account. (No setup code: an account already exists.)"
  fi
  say ""
  say "  Files:   $dir"
  say "  Backup:  cd $dir && docker compose run --rm backup"
  say "  Update:  run the install command again"
  say "  Stop:    cd $dir && docker compose stop"
  say ""
  if [ "$lan_mode" = 1 ]; then
    warn "On a plain-http network address the phone's live scanner is switched off by the browser; 'Take a photo' still works."
    warn "Only use --lan on a network you trust. For use away from the shop, install with --domain instead."
  fi
}

main "$@"
