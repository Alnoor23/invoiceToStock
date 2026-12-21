# Architecture

This page explains how Invoice to Stock is put together and why. Sections marked **(planned)** describe the design for
upcoming milestones; everything else exists in the repository today.

## Overview

```
Browser (React + Vite)
        │  JSON over HTTP, validated with shared Zod schemas
        ▼
Fastify API ──────────────► PostgreSQL
   │                          workspaces, suppliers, products, invoices,
   │                          invoice_lines, stock_movements (append-only), audit_log
   ├── (planned) file storage: local disk or S3-compatible bucket
   └── (planned) AI provider: Gemini, Groq, OpenRouter, OpenAI-compatible, or local (Ollama)
```

In production the API also serves the built web app, so a whole install is a single container plus a database.

## Repository structure

| Path | Role |
| --- | --- |
| `apps/api` | Fastify server, configuration, migrations, tests |
| `apps/web` | React single-page app |
| `packages/shared` | Zod schemas and TypeScript types used by both, so the two sides cannot drift apart |

## Configuration

All settings are environment variables, validated once at startup (`apps/api/src/config.ts`). Invalid settings stop the
server with a complete list of problems. Cross-field rules are enforced too: for example, choosing an AI provider
requires its key or URL and a model name.

## Database

Migrations are plain numbered SQL files in `apps/api/migrations`, applied in order, each in its own transaction.
Applied migrations are recorded with a checksum, and editing one afterwards is an error, so every install ends up with the
same schema. A PostgreSQL advisory lock makes it safe to start several instances at once.

Design rules the schema follows:

- **Append-only stock ledger.** Current stock is the sum of `stock_movements.quantity_delta`; a database trigger rejects
  updates and deletes. Mistakes are fixed with a new `correction` movement, so history can always be audited.
- **An invoice line posts to stock once.** A unique index on `stock_movements.invoice_line_id` makes double posting
  impossible, even with concurrent requests.
- **Duplicate invoices are blocked** per supplier and document number.
- **Money is integer cents** (`bigint`). Unit prices keep four decimals because supplier prices are often fractions of a cent.
- **Every business record belongs to a workspace**, directly or through its invoice. A self-hosted install has one. The online demo gives each visitor a temporary
  workspace with an expiry time; deleting it removes all its data, including its ledger, through foreign-key cascades.

## Accounts and sessions

- **One owner per installation.** A new database has no users. The server prints a one-time setup code at startup
  (kept in memory, new after each restart, discarded once used); creating the owner needs that code, so only someone
  who can read the server's log can claim a fresh installation. Creating the owner is serialised with a database lock, so
  two simultaneous setups cannot both succeed.
- **Passwords** are hashed with scrypt from Node's standard library (cost parameters are stored with each hash, so they
  can be raised later without invalidating old ones). Unknown emails take the same time as wrong passwords.
- **Sessions** are server-side rows. The browser holds a random 32-byte token in an `HttpOnly`, `SameSite=Lax` cookie
  (`Secure` when the site is https); the database stores only a SHA-256 hash of it, so a leaked database cannot be used
  to sign in. Sessions slide: activity extends them, at most once an hour.
- **Cross-site requests** are refused for anything that changes data: the `Origin` header must match `PUBLIC_URL` (or the
  request's own host), and `Sec-Fetch-Site: cross-site` is rejected.
- **Sign-in attempts** are rate limited per IP address on top of the general limit.

## Tenant isolation

Every row a user can see or change belongs to a workspace, and the workspace always comes from the signed-in session,
never from the request. Every query on `/api/suppliers`, `/api/products` and `/api/stock` is filtered by it; a record in
someone else's workspace answers "not found", the same as one that does not exist. Tests create two shops and try to
read, edit, delete and post stock to each other's records.

## Stock changes

All stock changes go through one rule: lock the product row, then add to the ledger. That makes concurrent sales of the
same product take turns, and lets a **stocktake** work out its correction (counted quantity minus what the books say)
from a number that cannot change underneath it. Quantities have at most three decimals and are summed exactly in the
database. Stock may go negative, because a sale can be recorded before the delivery that covers it; negative stock is
flagged on screen as something to check.

## Invoice pipeline (planned)

```
upload → extract → verify → match → review → post to stock
```

1. **Upload.** A photo or PDF is stored; an invoice record is created with status `uploaded`.
2. **Extract.** The configured AI provider returns structured JSON, which must pass a strict schema. Output that fails
   validation is rejected, not guessed at. Raw output is kept for debugging and benchmarking.
3. **Verify.** The country pack checks totals, VAT and the invoice's fiscal data (see [country packs](country-packs.md)).
   Failures become visible warnings on the invoice.
4. **Match.** Each line is linked to one of your products, trying the most reliable method first: exact supplier code,
   then EAN, then fuzzy text match, then an AI suggestion. Case sizes ("caixa de 12") convert purchase units to stock units.
5. **Review.** Lines the extractor or matcher was unsure about wait for a human. Confirmed corrections are remembered as
   product aliases, so the same supplier line never needs fixing twice.
6. **Post.** Approving an invoice appends one ledger movement per confirmed line, atomically.

Nothing reaches stock without passing verification or an explicit human approval.

## AI providers (planned)

Providers sit behind one small interface (send image/text and a schema, get validated JSON). The hosted ones are Gemini,
Groq and OpenRouter; `openai-compatible` covers any server that speaks that API; `ollama` runs a model locally so
invoices never leave the machine. Choosing and configuring a provider is done only through environment variables.

## Demo mode

`DEMO_MODE=true` changes the app into a public showcase. Sign-in and setup are switched off; one button creates a sandbox
workspace with a made-up Portuguese shop (16 products with in-store barcodes that can never belong to a real product,
three fictional suppliers without tax numbers, two weeks of sales). The visitor gets a session that ends when the
sandbox does. Expired sandboxes are deleted every ten minutes, and also when a newcomer would otherwise be turned away;
signing out of the demo deletes it at once. Foreign-key cascades remove everything, including the ledger.

Limits keep a public demo from being abused: sandboxes started per IP address per hour, a ceiling on how many exist
(counted under a database lock so a burst of requests cannot exceed it), and row limits inside each sandbox
(100 products, 30 suppliers, 1,000 stock movements). An AI budget cap will be added with the extraction milestone.

## Security model

- Security headers on every response (Helmet), and a configurable per-IP rate limit.
- A hard request-size limit (`MAX_UPLOAD_MB`).
- The public configuration endpoint exposes only non-secret values; a test asserts that keys and connection strings never appear in it.
- The container runs as an unprivileged user, and the database is not published outside the compose network.
- Authentication, sessions and tenant isolation are described above. Known gaps: one user per installation, no two-factor
  sign-in, no email password reset, and no outside security review yet. See the note in
  [self-hosting](self-hosting.md#security-note-read-this-first).

## Testing

- Unit and HTTP tests run without any services.
- Database tests (migrations, ledger rules, duplicate protection, demo cleanup) run against a real PostgreSQL when
  `TEST_DATABASE_URL` is set. CI always provides one. Each run works inside its own throwaway schema.
- Extraction quality will be measured against a public set of synthetic invoices (see the [roadmap](roadmap.md)).
