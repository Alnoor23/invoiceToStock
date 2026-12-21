# Self-hosting

Invoice to Stock runs on your own computer or server. The data stays with you, and nobody else can see it.

Pick the way that fits you:

| I want to... | Use |
| --- | --- |
| Try it, or run it in my shop | [The one-line installer](#install-in-one-line) (Windows, Mac, Linux) |
| Open it from phones in the shop | The installer with [`--lan`](#use-it-from-phones-in-the-shop) |
| Use it from anywhere, with HTTPS | The installer with [`--domain`](#put-it-on-the-internet-with-https) |
| Host it in the cloud | [Render](#render-and-other-hosts) or any server that runs Docker |
| Run it without Docker | [Without Docker](#without-docker) |

> ## Security note: read this first
>
> The app has a login (one owner account per installation), but it is still a young project and has not had an
> outside security review. If you put it on the internet:
>
> - Use the [HTTPS option](#put-it-on-the-internet-with-https). Without HTTPS, passwords and sign-in cookies travel in the clear.
> - Use a long password. There is no two-factor sign-in and no email-based password reset yet.
> - Take [backups](#backups) and keep a copy away from the computer.

## Install in one line

You need **Docker** and nothing else. If you do not have it yet:

- **Windows or Mac:** install [Docker Desktop](https://www.docker.com/products/docker-desktop/), open it, and wait until it says it is running.
- **Linux:** install [Docker Engine](https://docs.docker.com/engine/install/) (it includes Compose).

Then paste one line into a terminal.

**Windows** (PowerShell):

```powershell
irm https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.ps1 | iex
```

**Mac and Linux**:

```bash
curl -fsSL https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.sh | sh
```

It takes a minute or two. At the end it prints the address to open (`http://localhost:3000`) and a **setup code**, which the
first page asks for once, to create your account. After that you sign in with your email and password.

What the installer does, and nothing more:

1. Checks that Docker is running.
2. Makes the folder `invoice-to-stock` in your home folder and puts four small files in it (`docker-compose.yml`, a
   Caddy file for HTTPS, and the backup and restore scripts).
3. Writes a `.env` file with a randomly generated database password. Only you can read it.
4. Downloads the app and starts it, together with its database, in Docker.

You can read the installer before running it: [`install.sh`](../install.sh) and [`install.ps1`](../install.ps1).
The `curl | sh` style needs trust in the source; if you would rather not, download the file, read it, and run it.

### Options

Add them after the command. On Mac and Linux, put `sh -s --` before them:

```bash
curl -fsSL https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.sh | sh -s -- --lan --port 8080
```

On Windows, save the script first, or run it as a script block:

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.ps1))) -Lan -Port 8080
```

| Mac and Linux | Windows | What it does |
| --- | --- | --- |
| `--lan` | `-Lan` | Lets phones and other computers on the same network connect |
| `--domain NAME` | `-Domain NAME` | Serves `https://NAME` with an automatic certificate |
| `--port NUMBER` | `-Port NUMBER` | Uses another port instead of 3000 (when something else already uses it) |
| `--dir FOLDER` | `-Dir FOLDER` | Keeps the files in another folder |
| `--version TAG` | `-Version TAG` | Installs a specific release instead of the latest |
| `--no-start` | `-NoStart` | Sets everything up but does not start it |

Running the installer again **updates** the app. It saves a backup first, keeps your data and settings, and replaces
only the app.

### Everyday commands

Run them in the installation folder (`cd ~/invoice-to-stock`, or `cd $HOME\invoice-to-stock` on Windows):

```bash
docker compose ps                 # is it running?
docker compose logs -f app        # watch the log; Ctrl+C stops watching, not the app
docker compose stop               # stop it (the data stays)
docker compose up -d              # start it again
```

It starts again by itself after the computer restarts, as long as Docker starts.

## Use it from phones in the shop

The photo and QR scan work best from a phone. Install with `--lan` (`-Lan` on Windows), keep the computer on, and open
the address the installer prints (for example `http://192.168.1.20:3000`) on any phone on the same wifi. In the app,
**Settings > Connect your phone** shows the same address as a QR code.

Things to know:

- This is plain `http`, so use it only on a network you trust (your shop's wifi, not a public one).
- Browsers switch the **live camera scanner** off on plain-http network addresses. **Take a photo** (which opens the
  phone's own camera) and **Choose a picture** work normally. For the live scanner on phones, use the
  [HTTPS option](#put-it-on-the-internet-with-https).
- On Windows, the first time, a firewall question may appear. Allow Docker on **Private networks**.
- The computer must be on and awake, or the phones cannot reach it.

## Put it on the internet with HTTPS

Use this to reach the app from anywhere, with every phone feature (including the live scanner) working. You need:

- a computer or server that is always on, with Docker;
- a name such as `stock.example.com` that points to its public address (an `A` record at your domain provider);
- ports **80 and 443** reachable from the internet (open them on your router or firewall).

```bash
curl -fsSL https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.sh | sh -s -- --domain stock.example.com
```

The installer adds [Caddy](https://caddyserver.com), a web server that gets a free certificate from Let's Encrypt and
renews it by itself, sets `PUBLIC_URL` and `TRUST_PROXY`, and keeps the app itself private behind Caddy. The first visit
can take a minute while the certificate is issued. If it does not work, check that the name points to this server
and that ports 80 and 443 are open (`docker compose logs caddy` explains what Caddy is waiting for).

## Docker Compose by hand

The installer only sets up the files below. You can do the same yourself:

```bash
git clone https://github.com/YOUR_USERNAME/invoice-to-stock.git
cd invoice-to-stock
cp .env.example .env              # then set POSTGRES_PASSWORD (for example: openssl rand -hex 24)
docker compose up -d
```

What you get:

- `db`: PostgreSQL 16 with its data in the `db-data` Docker volume. It is not reachable from outside the compose network.
- `app`: the API and the web app, on port 3000, with a health check at `/api/health`.
- `caddy` (only with `COMPOSE_PROFILES=https` and `SITE_ADDRESS=your.name` in `.env`): HTTPS.
- `backup` and `restore` (one-off jobs, see [Backups](#backups)).

To build the image from source instead of downloading it:
`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.

`docker compose down -v` stops everything **and deletes the database**. It cannot be undone.

## Without Docker

Requirements: Node.js 22 or newer and a PostgreSQL 13+ server with an empty database.

```bash
git clone https://github.com/YOUR_USERNAME/invoice-to-stock.git
cd invoice-to-stock
npm ci
npm run build
cp .env.example .env
```

In `.env`, uncomment and set `DATABASE_URL`, then start the server from the repository root:

```bash
node --env-file=.env apps/api/dist/server.js
```

Migrations run at startup. To run them separately, set `AUTO_MIGRATE=false` and use `npm run db:migrate`.

To keep it running after you log out, use a process manager such as systemd. A minimal unit:

```ini
[Unit]
Description=Invoice to Stock
After=network.target postgresql.service

[Service]
WorkingDirectory=/opt/invoice-to-stock
ExecStart=/usr/bin/node --env-file=/opt/invoice-to-stock/.env apps/api/dist/server.js
Restart=on-failure
User=invoice

[Install]
WantedBy=multi-user.target
```

## First run

A new installation has no users. The first time the server starts, it prints a **setup code** in its log:

```bash
docker compose logs app          # look for the box that says FIRST-RUN SETUP
```

Open the app, enter the code, your shop name, your email and a password (at least 10 characters). That creates the
owner account and signs you in. The code exists so that nobody who finds your server on the internet before you do can
claim it: only someone who can read the server's log can set it up. It is created again after every restart and stops
working once the account exists.

After that, the app shows a sign-in page. Sessions last 30 days without activity (`SESSION_TTL_DAYS`), and signing
out, or changing your password, ends them. Changing the password also signs out every other device.

**Forgot the password?** Anyone with shell access to the server can set a new random one:

```bash
docker compose exec app node apps/api/dist/cli.js reset-password you@example.com
# without Docker:  node --env-file=.env apps/api/dist/cli.js reset-password you@example.com
```

It prints the new password once and signs the account out everywhere. Change it again from the Account page.

## Your own reverse proxy

If you already run nginx, Traefik or similar, keep the app on `127.0.0.1` (the default), point the proxy at port 3000,
and set two things in `.env`:

- `PUBLIC_URL=https://invoices.example.com`, the address people type. The sign-in cookie is then marked `Secure`, and
  the app refuses state-changing requests that come from any other website.
- `TRUST_PROXY=true`, so rate limiting sees each visitor's real address.

With nginx, pass the original host and address along (`proxy_set_header Host $host;`,
`proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;`), send HTTPS traffic only, and raise the upload limit with
`client_max_body_size 12m;`. nginx allows only 1 MB by default, which is smaller than a phone photo; the app itself accepts
`MAX_UPLOAD_MB` (default 10).

Only set `TRUST_PROXY=true` when a proxy really is in front. Otherwise visitors could fake their address.

## Render and other hosts

**Render.** The repository contains a [`render.yaml`](../render.yaml). In Render choose **New > Blueprint**, pick your copy of the
repository, and confirm: it creates the web service (built from the Dockerfile) and a PostgreSQL database and connects
them. When it has deployed, open the service's **Logs** to find the setup code. Render's free web services go to sleep when
idle and its free database is time-limited, so check [their current limits](https://render.com/docs/free) before
relying on it; the paid plans remove both limits. Set `DEMO_MODE` to `true` in the service's environment for a public demo.

**Any server that runs Docker** (a VPS, a home server, a NAS): use the one-line installer there, with `--domain` for HTTPS.
Or run the published image yourself: `ghcr.io/YOUR_USERNAME/invoice-to-stock` is built for both Intel/AMD (`amd64`)
and ARM (`arm64`, which includes Raspberry Pi 4 and 5 and Apple Silicon). Tags: `latest`, and a version number such as
`1.0.0` for each release.

**Free hosting for a public demo.** Free plans change often, so check each provider's current limits first.

| Part | Option | Watch out for |
| --- | --- | --- |
| App | A free web service on [Render](https://render.com/docs/free) (deploy from the Dockerfile) | Sleeps after inactivity, so the first request is slow; instances can be restarted |
| Database | [Neon](https://neon.com) free PostgreSQL | Storage and compute caps; check whether the free database expires or pauses when idle, because either breaks a demo link |

Set `DATABASE_URL` to the provider's connection string, `TRUST_PROXY=true`, `PUBLIC_URL` to your site's address and
`DEMO_MODE=true` for a public demo.

In demo mode there is no sign-up and no sign-in. A visitor presses one button and gets a private sandbox: a made-up
shop with 16 products and two weeks of sales, plus three sample invoices to scan. It deletes itself after
`DEMO_TTL_MINUTES` (default 2 hours) or when the visitor ends the demo. To keep a public demo from being abused, each IP
address can start `DEMO_STARTS_PER_HOUR` sandboxes, at most `DEMO_MAX_WORKSPACES` exist at once, and each sandbox is
limited to 100 products, 30 suppliers and 1,000 stock movements. A demo server and a real installation should use
different databases. The demo never calls an AI service. More in [Hosting the demo](hosting-the-demo.md).

Do not put real invoices through a free AI tier whose terms allow your data to be used for training.

## Settings reference

Every setting is an environment variable; `.env.example` lists them with comments. The app validates them at startup
and prints all problems at once.

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | none (required) | PostgreSQL connection string. Docker Compose builds it for you |
| `POSTGRES_PASSWORD` | none | Docker Compose only: password of the bundled database (required) |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | Where the server listens inside its environment |
| `BIND_ADDRESS` / `APP_PORT` | `127.0.0.1` / `3000` | Docker Compose only: address and port published on the host |
| `APP_IMAGE` | `ghcr.io/YOUR_USERNAME/invoice-to-stock:latest` | Docker Compose only: which published image to run (the installer sets it) |
| `SITE_ADDRESS` | none | Docker Compose only: the name Caddy serves with HTTPS, with `COMPOSE_PROFILES=https` |
| `COMPOSE_PROFILES` | none | Docker Compose only: `https` turns on Caddy |
| `BACKUP_KEEP` | `14` | Docker Compose only: how many dated backup folders to keep (0 keeps all) |
| `HOST_UID` / `HOST_GID` | `0` | Docker Compose only: who owns the backup files on Linux and Mac (the installer sets them) |
| `AUTO_MIGRATE` | `true` | Apply database migrations at startup |
| `PUBLIC_URL` | none | The address people use in the browser (`https://...`). Sets secure cookies and the allowed origin |
| `SESSION_TTL_DAYS` | `30` | Days a sign-in lasts without activity |
| `LOGIN_RATE_LIMIT_PER_MINUTE` | `10` | Sign-in attempts per minute per IP address |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-For` from a reverse proxy |
| `RATE_LIMIT_PER_MINUTE` | `120` | Requests per minute per IP address |
| `MAX_UPLOAD_MB` | `10` | Largest request body accepted |
| `COUNTRY_PACK` | `pt` | Fiscal rules to apply (only `pt` today) |
| `DEMO_MODE` | `false` | Disposable per-visitor sandboxes, cleaned up automatically (turns off sign-in) |
| `DEMO_TTL_MINUTES` | `120` | How long a sandbox lives (5 to 1440) |
| `DEMO_MAX_WORKSPACES` | `200` | Most sandboxes that can exist at once |
| `DEMO_STARTS_PER_HOUR` | `5` | Sandboxes one IP address can start per hour |
| `LOG_LEVEL` | `info` | `fatal` to `trace`, or `silent` |
| `BASE_PATH` | path of `PUBLIC_URL` | Serve the app from a folder such as `/demo/invoice-to-stock` instead of the root. See [Hosting the demo](hosting-the-demo.md) |
| `DATA_DIR` | `./data` (`/data` in Docker) | Folder for the app's own files: `secret.key`, which protects API keys saved in Settings |
| `APP_SECRET` | none | Your own secret (32+ characters) instead of the generated `secret.key` |
| `LAN_URL` | none | Address phones on the same wifi should use, e.g. `http://192.168.1.20:3000` (shown as a QR code in Settings) |
| `AI_RATE_LIMIT_PER_MINUTE` | `10` | AI calls per minute per IP address (connection test, reading invoices) |
| `AI_PROVIDER` | `none` | Fallback when nobody has chosen one in Settings: `none`, `gemini`, `groq`, `openrouter`, `mistral`, `openai-compatible` or `ollama` |
| `AI_API_KEY` | none | Required for `gemini`, `groq`, `openrouter`, `mistral` |
| `AI_MODEL` | none | Required whenever `AI_PROVIDER` is not `none` |
| `AI_BASE_URL` | none | Required for `openai-compatible` and `ollama` |
| `WEB_DIST_DIR` | auto | Folder with the built web app, if you keep it elsewhere |

## Backups

Your data lives in PostgreSQL, and one small file, `secret.key`, protects the API keys saved in Settings. One command
saves both:

```bash
cd ~/invoice-to-stock
docker compose run --rm backup
```

It creates a folder such as `backups/2026-12-20-093000` containing `database.sql`, `secret.key` and a checksum file. The
newest 14 are kept (`BACKUP_KEEP` changes that). **Copy that folder somewhere other than the computer itself**, such as
a USB drive or cloud storage; a backup on the same disk does not survive the disk.

**Restore** (this replaces everything in the app with the backup):

```bash
docker compose stop app
docker compose run --rm -e FROM=latest restore          # or FROM=2026-12-20-093000
docker compose start app
```

The restore saves the current state first (as `...-before-restore`), so a wrong choice can be undone, refuses a damaged
backup, and refuses to run while the app is still running. To move to another computer: install there, copy the
`backups` folder across, and restore.

**Automatic daily backups.** On Linux or Mac, add this line with `crontab -e`:

```
0 3 * * * cd $HOME/invoice-to-stock && docker compose run --rm -T backup
```

On Windows, create a Task Scheduler task that runs
`powershell -Command "cd $HOME\invoice-to-stock; docker compose run --rm -T backup"` every day.

Test a restore at least once, before you need it.

## Updating

Run the install command again. It saves a backup first, downloads the newest app, and restarts it; your data and
settings stay. By hand, in the installation folder:

```bash
docker compose run --rm backup
docker compose pull
docker compose up -d
```

Migrations apply automatically, and the app refuses to start if an already-applied migration file was modified. Read the
release notes for anything that needs manual steps.

## Uninstalling

```bash
cd ~/invoice-to-stock
docker compose down        # removes the containers, keeps your data
docker compose down -v     # also deletes the database and everything saved. Cannot be undone.
```

Then delete the folder. Keep your `backups` folder if you may want the data again.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| The installer says Docker is not running | Open Docker Desktop and wait until it says it is running (Windows and Mac), or start the `docker` service (Linux) |
| "permission denied" talking to Docker on Linux | Run the installer with `sudo`, or add your user to the `docker` group and sign in again |
| "port is already allocated" | Something else uses port 3000 (or 80 and 443 with `--domain`). Install with `--port 8080`, or stop the other program |
| "Could not download the app image" | No internet connection, or the project's package on GitHub is still private (the owner can make it public under the package's settings) |
| The page does not open | `docker compose ps` should show `app` as running (healthy). `docker compose logs app` shows why not |
| The app prints a list of invalid settings and exits | Fix each listed variable in `.env`; all problems are reported together |
| "Could not connect to the database" | Wrong `DATABASE_URL`, or the database is not running or not reachable |
| The page loads but shows "API is not reachable" | The API crashed; check `docker compose logs app` |
| Phones cannot reach the address | The install was not done with `--lan`, the computer is asleep, or the phone is on another network (or a guest wifi that blocks devices from each other) |
| The live scanner button is missing on the phone | Browsers allow the camera in a live scanner only on `https` or `localhost`. Use "Take a photo", or the [HTTPS option](#put-it-on-the-internet-with-https) |
| Everyone gets rate limited behind a proxy | Set `TRUST_PROXY=true` |
| The setup page asks for a code you cannot find | Read the server log (`docker compose logs app`). Restarting the app prints a new code |
| Sign-in works, but saving anything fails with "Request blocked: it did not come from this site" | Set `PUBLIC_URL` to exactly the address in the browser's address bar, and make your proxy pass the `Host` header |
| You are signed out again straight away on https | `PUBLIC_URL` is missing or says `http://`, so the cookie rules do not match. Set it to the `https://` address |
| Saved AI keys stopped working after a restore or move | `secret.key` was not restored with the database. Enter the keys again in Settings, or restore a backup that contains `secret.key` |
| You forgot your password | Run the `reset-password` command in [First run](#first-run) |
