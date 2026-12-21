# Contributing

Thanks for helping. This project is meant to be useful to real shops, so reports from people who actually run one are as
valuable as code.

## Ways to help

- **Describe a real workflow**: how invoices arrive, how you track stock today, what goes wrong.
- **Report bugs** with the steps to reproduce, your settings (without secrets) and what you expected.
- **Add a country pack** once the interface exists (see [country packs](docs/country-packs.md)).
- **Improve the docs**, especially the self-hosting guide.

> **Never attach real invoices** to issues or pull requests. They contain tax numbers and business details. Use
> synthetic or fully anonymised samples.

## Local development

Requirements: Node.js 22+, npm, and a PostgreSQL 13+ server.

```bash
npm ci
cp .env.example .env
```

A throwaway database in Docker is the easiest option:

```bash
docker run --name its-dev-db -e POSTGRES_PASSWORD=postgres -p 5432:5432 -d postgres:16-alpine
```

Then set this in `.env`:

```
DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres
```

Start everything:

```bash
npm run dev      # API on http://localhost:3000, web app on http://localhost:5173 (proxies /api to the API)
```

The API applies migrations when it starts. Run them on their own with `npm run db:migrate`.

The first visit to a new database asks for a setup code, which the API prints in its terminal. To skip accounts while
you work on something else, add `DEMO_MODE=true` to `.env`: the app then opens a disposable made-up shop with one click.
To reset the owner's password, run `npm run cli -w @invoice-to-stock/api -- reset-password you@example.com`.

## Checks

Run these before opening a pull request; CI runs the same:

```bash
npm run typecheck
npm test
npm run build
```

CI also runs the end-to-end suite (below), checks that the Docker image builds and reads an invoice, runs the installers
and a backup and restore with real Docker, and publishes the image from `main` and from version tags.

Tests that need a database are skipped unless you provide one. They create and delete their own temporary schema, so any
PostgreSQL server you can write to is fine:

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm test
```

## End-to-end tests

`e2e/` holds a Playwright suite that drives the built app in a real browser: first-run setup, catalogue, settings,
capturing an invoice from a photo and from a live (fake) webcam, insights, the public demo, hosting under a sub-folder,
security headers and an accessibility scan (axe) of every screen in light, dark and phone layouts. A test fails on any
browser console error.

It starts its own servers, each with a fresh database, and a fake AI service, so it needs no API key and never touches
your own data. It needs a PostgreSQL server it may create databases on:

```bash
npm run build
npm run e2e:install    # once: downloads the test browser
E2E_ADMIN_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres npm run e2e
```

`npx playwright show-report e2e/report` opens the last report. Run the whole suite rather than a single test with `-g`:
the owner specs build on each other in file order, so a lone test can fail for lack of its setup. If your machine has
Chrome but not the test browser, set `E2E_CHROME_PATH` to it.

## Installers and hosting files

`install.sh`, `install.ps1`, `docker-compose.yml` and `deploy/` are what shop owners run, so they get their own checks:

```bash
shellcheck -s sh install.sh deploy/backup.sh deploy/restore.sh
bash deploy/test/installers.sh     # runs the installers against a stand-in docker (and install.ps1 if pwsh is installed)
```

To run the app from your working copy in Docker instead of the published image:
`docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build`.

To publish a release, push a tag: `git tag v1.0.0 && git push origin v1.0.0`. CI builds the image for Intel/AMD and ARM,
and tags it `1.0.0`, `1.0` and `latest`. The first time, make the package public on GitHub (your profile > Packages >
invoice-to-stock > Package settings > Change visibility), or people cannot download it.

## README pictures

The screenshots, the demo clip and the banner in `docs/media` are recorded from the running app, not drawn by hand.
After a visible change, rebuild them:

```bash
npm run build
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres npm run media
```

It starts a demo server and an owner server against throwaway databases, needs Chrome (`E2E_CHROME_PATH` if Playwright's
browser is not installed) and `ffmpeg`, and rewrites the files in `docs/media`. Look at them before you commit.
The social preview (`social-preview.png`) is uploaded by hand under the repository's Settings, Social preview.

## Database changes

- Add a new numbered file in `apps/api/migrations` (for example `002_add_something.sql`). **Never edit a migration
  that has been released**; the app refuses to start if an applied migration changed.
- Keep the stock ledger append-only and money in integer cents.
- Add a test in `apps/api/test/database.test.ts` for any rule the database enforces.

## Code style

- TypeScript in strict mode; the shared Zod schemas in `packages/shared` are the contract between API and web app.
- Validate everything that crosses a boundary (environment, requests, AI output).
- Keep secrets out of logs and out of anything served to the browser.
- Formatting follows `.editorconfig`.

## Pull requests

- Keep them focused and explain the problem they solve.
- Add or update tests for behaviour changes, and docs for anything users will notice.
- By contributing you agree that your work is released under the [MIT license](LICENSE).
