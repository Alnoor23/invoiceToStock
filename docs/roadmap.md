# Roadmap

Invoice to Stock turns a photo of a supplier invoice into a verified stock update. Version 0.1 is the **core loop plus
the parts that make it feel like a product**: seamless invoice capture, a Settings page, simple insights, a live demo
and one-command self-hosting.

## Principles

- **The fiscal QR proves the numbers.** Portuguese invoices carry a QR code with the supplier, date, document number
  and totals, but no line items. An extractor (AI, typing, a file) reads the lines; the QR proves they add up.
- **Code computes, AI explains.** Every number (stock, reorder quantities, discounts) comes from deterministic code.
  AI only reads documents, words a summary and drafts text. Everything works with `AI_PROVIDER=none`.
- **Works on a shop wifi.** Taking a photo works over plain http on a local network. Live scanning needs HTTPS or
  localhost, so it is an upgrade, not a requirement.
- **One command to back up.** The data lives in PostgreSQL, and one small key file protects saved API keys. `docker compose run --rm backup` saves both.

## Milestones

| # | Milestone | Contents | Status |
| --- | --- | --- | --- |
| 0 | Foundation | Monorepo, API skeleton, schema and migrations, Docker self-hosting, CI, docs | Done |
| 1 | Data and access | Login, demo sandboxes, suppliers, products, stock ledger, web UI | Done |
| 2 | Foundation lean | Colour-coded toasts, Settings page (shop, appearance, AI key with FAQ, connect your phone), encrypted key vault, base-path support for `/demo/...` | Done |
| 3 | Capture | Take a photo or scan live, fiscal QR parsing, duplicate detection, extraction chain (typed lines, AI), total check against the QR, review screen, atomic stock-in, supplier-code learning, expiry dates | Done |
| 4 | Demo | Three bundled sample invoices that replay saved extraction, so the demo needs no AI key | Done |
| 5 | Insights lite | Reorder list, slow movers, expiring batches (first-expired-first-out), optional AI-worded summary | Done |
| 6 | Quality | Playwright end-to-end suite, accessibility checks, CI | Done |
| 7 | Hosting kit | Published Docker image, one-line installers, HTTPS profile, backup and restore, deploy file, guides | Done |
| 8 | Presentation | README with real screenshots and a recorded flow, social preview image | Done |

## Decisions

| Question | Decision | Why |
| --- | --- | --- |
| SaaS or self-hosted? | Self-hosted first. The demo is the only hosted instance. | A SaaS means holding other shops' data, privacy duties and AI costs (Google's terms allow only paid Gemini for apps serving EEA users). |
| Static React app with no server? | No | A phone and a back-office PC cannot share data without a server. |
| Embedded database for no-Docker installs? | Later, after a spike | PGlite is single-connection and does not fit a web server. `embedded-postgres` ships real Postgres but is labelled beta. |
| Issuing invoices, quotes or pro-formas? | Out of scope | They must come from AT-certified software. This tool covers the buying side. |
| B2B e-invoice XML import? | Later | Structured B2B e-invoicing is not mandatory in Portugal yet; small suppliers send PDFs and paper. |
| Where does the demo run? | Free web host plus Neon Postgres, served under `PUBLIC_URL`'s path | Render's free database expires after 30 days; Neon's free plan has no expiry. |

## Left for later

- Sales import from a till (SAF-T and CSV), purchase orders, price history, shelf labels.
- Several users per shop, email-based password reset, an audit-log screen.
- A no-Docker "shop PC" bundle with embedded Postgres, Portuguese translation of the interface.
- More country packs.

## Deliberately out of scope

- Issuing invoices or any tax filing
- Point-of-sale features
- Multi-shop organisations
- Native mobile apps (the web app is built to work on a phone)

## How to influence it

Open an issue describing the problem you have, not only the feature you want. Real shop workflows shape the order of
this list.
