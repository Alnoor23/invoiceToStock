<p align="center">
  <img src="docs/media/banner.png" alt="Invoice to Stock: photograph a supplier invoice, check it against its own QR code, update your stock" width="100%">
</p>

<p align="center">
  <a href="https://github.com/YOUR_USERNAME/invoice-to-stock/actions/workflows/ci.yml"><img src="https://github.com/YOUR_USERNAME/invoice-to-stock/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1f4e9c" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-22%2B-1b6e3c" alt="Node 22 or newer">
  <img src="https://img.shields.io/badge/TypeScript-everywhere-1f4e9c" alt="TypeScript">
  <img src="https://img.shields.io/badge/runs%20on-your%20own%20computer-16222b" alt="Runs on your own computer">
</p>

<p align="center">
  <a href="https://alnoor.bladd.dev/demo/invoice-to-stock/"><img src="https://img.shields.io/badge/Try%20the%20live%20demo-no%20sign--up-ffd23f?style=for-the-badge&labelColor=2a2200" alt="Try the live demo, no sign-up"></a>
  &nbsp;
  <a href="docs/self-hosting.md#install-in-one-line"><img src="https://img.shields.io/badge/Install%20it%20in%20one%20line-Windows%20Mac%20Linux-1f4e9c?style=for-the-badge" alt="Install it in one line on Windows, Mac or Linux"></a>
</p>

<p align="center">
  <b>Take a photo of a supplier invoice. The app checks the numbers against the invoice's own QR code, then adds the goods to your stock.</b><br>
  Free, open source, and built for small shops. Portugal first.
</p>

<p align="center">
  <a href="docs/media/demo.mp4"><img src="docs/media/demo.gif" alt="A 30 second tour: open the demo shop, scan a sample invoice, fix a price the AI misread, add the goods to stock" width="860"></a>
  <br>
  <sub>A real recording of the app, 30 seconds. <a href="docs/media/demo.mp4">Watch it in higher quality</a>.</sub>
</p>

---

## Why this exists

A small shop gets a paper invoice with every delivery. Someone then types it into the stock list by hand, or nobody does.
AI "invoice readers" can pull the text off the page, but they cannot tell you when they got it wrong.

Portuguese invoices carry a fiscal QR code with the supplier, the date and the **totals**. It does not list the lines, so
an AI (or you) has to read those. The app then checks that the lines and VAT add up to the total in the code. When they do,
you see a green seal. When they do not, the seal turns amber and says which VAT rate no longer adds up, and by how much.

|  |  |
| --- | --- |
| **Every number is checked** | The lines are added up and compared with the QR code, at every VAT rate. A price the AI misread cannot slip through quietly. |
| **Code computes, AI explains** | Stock, reorder amounts and totals come from plain code. AI only reads the picture and words a summary. Everything works with AI switched off. |
| **Stock history cannot be rewritten** | Stock is the sum of an append-only ledger. A mistake is fixed with a correction entry, so you can always see what happened. |
| **Your data stays with you** | Run it on your own computer. Pick a local AI model if invoices must never leave the building. |

## How it works

```mermaid
flowchart LR
    A["Photo or live scan<br>of the invoice"] --> B["Read the QR code<br>supplier, date, totals"]
    A --> C["Read the lines<br>AI or typed by you"]
    B --> D{"Lines add up<br>to the QR total?"}
    C --> D
    D -- yes --> E["Green seal"]
    D -- no --> F["Amber seal: which<br>VAT rate is off"]
    F --> G["You fix it"]
    G --> D
    E --> H["Add to stock<br>one step, all or nothing"]
```

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/media/review-mismatch.png" alt="The review screen when a price does not match the QR code: the line to check is marked"></td>
    <td width="50%"><img src="docs/media/review-match.png" alt="The review screen after the price is corrected: a green seal says the invoice matches its QR code"></td>
  </tr>
  <tr>
    <td align="center"><sub>The AI misread a price. The app says which VAT rate no longer adds up.</sub></td>
    <td align="center"><sub>One correction later, the lines match the QR code.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/stock-light.png" alt="The stock list in the light theme, with shelf-edge price tags for the quantity"></td>
    <td><img src="docs/media/stock-dark.png" alt="The stock list in the dark theme"></td>
  </tr>
  <tr>
    <td align="center"><sub>Stock, light theme.</sub></td>
    <td align="center"><sub>Stock, dark theme.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/insights.png" alt="Insights: products to order soon, best-before dates, products that are not selling"></td>
    <td><img src="docs/media/settings.png" alt="Settings: choose an AI provider, with a plain-language guide to getting a free key"></td>
  </tr>
  <tr>
    <td align="center"><sub>Insights: what to order, what expires, what does not sell.</sub></td>
    <td align="center"><sub>Settings: pick an AI, with a guide to free keys.</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/media/phone-scan.png" alt="Scan screen on a phone" width="23%">
  <img src="docs/media/phone-review.png" alt="Review screen on a phone" width="23%">
  <img src="docs/media/phone-stock.png" alt="Stock list on a phone" width="23%">
  <img src="docs/media/phone-insights.png" alt="Insights on a phone" width="23%">
  <br>
  <sub>Built for the phone in your hand at the back door, as much as the computer in the office.</sub>
</p>

## What it does

- **Scan or upload.** Take a picture with the phone camera, choose a photo, or point the live scanner at the QR code. Big camera pictures are shrunk on the device before they are sent.
- **Checks before it trusts.** The invoice's fiscal QR code is parsed, the lines and VAT are added up and compared, and an invoice that was already entered is flagged as a duplicate.
- **Review in one screen.** Every line is shown next to the picture. Fix a price, a quantity or an expiry date and the seal updates as you type.
- **Learns your products.** Match a supplier's line to your product once, and the next invoice remembers it.
- **All or nothing.** Adding to stock is one step. It either all happens or none of it does.
- **Insights without AI.** What to order from which supplier, what expires soon (soonest-expiring stock goes first), and what has not sold in a month. [How the numbers work](docs/insights.md).
- **Works in the shop.** Phone-friendly, light and dark themes, larger text, colour-coded notices at the bottom right, keyboard and screen-reader friendly. Accessibility is tested in the end-to-end suite.
- **Your records are yours.** Download stock, products and stock history as spreadsheets (Excel-friendly separators included).
- **Your AI, your key.** Gemini, Groq, OpenRouter, Mistral, any OpenAI-compatible server, or a local model through Ollama. Keys are stored encrypted. Settings has a plain-language guide to getting a free one.

## Try it

**Online demo (nothing to install).** Open the [live demo](https://alnoor.bladd.dev/demo/invoice-to-stock/), press the button, and you are in a private made-up shop that deletes itself. It has three sample invoices to scan, and it needs no AI key because it replays saved readings of those three.

**On your own computer.** You need [Docker](https://www.docker.com/products/docker-desktop/) and one pasted line.

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.ps1 | iex
```

Mac and Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/YOUR_USERNAME/invoice-to-stock/main/install.sh | sh
```

It takes a minute or two, then prints an address (`http://localhost:3000`) and a one-time **setup code** that the first page asks for.
Add `--lan` to open it from phones on the shop wifi, or `--domain shop.example.com` for HTTPS with an automatic certificate.
Updating, backups, restoring and every option are in the [self-hosting guide](docs/self-hosting.md).

You can read the installers before running them: [`install.sh`](install.sh) and [`install.ps1`](install.ps1).

## Questions

<details>
<summary><b>Do I need an AI key?</b></summary>

No. Without one you can still scan the QR code, type the lines in yourself, and the same checks apply. An AI key just saves the typing: it reads the lines off the photo. Settings explains how to get a free key, with the limits and the catches (some free plans may use what you send to improve their models).
</details>

<details>
<summary><b>Does it only work in Portugal?</b></summary>

The fiscal check is built for Portuguese invoices today. Fiscal rules live in [country packs](docs/country-packs.md), so other countries can be added. Without a QR code, the app still reads the lines, but it tells you plainly that it cannot check them against a printed total.
</details>

<details>
<summary><b>What happens when the AI gets it wrong?</b></summary>

That is the case the project is designed around. A wrong price or quantity makes the lines disagree with the QR code. The seal turns amber and names the VAT rate that is off, next to the invoice picture so you can compare. To add lines that still do not match, you have to tick a box saying you checked them. Nothing reaches your stock before you press Add to stock.
</details>

<details>
<summary><b>Can I use it from my phone?</b></summary>

Yes. Taking or choosing a photo works over plain http on your shop's wifi (`--lan`). The live scanner needs HTTPS or the computer itself, because browsers only allow the camera there.
</details>

<details>
<summary><b>Does it replace my invoicing software or my accountant?</b></summary>

No. It does not issue invoices, file taxes or do point of sale. It covers the buying side: invoices in, stock up to date.
</details>

<details>
<summary><b>Can I get my data out?</b></summary>

Yes. Settings has spreadsheet downloads, and a backup is one command (`docker compose run --rm backup`). See the [backup section](docs/self-hosting.md#backups).
</details>

## Built with

TypeScript throughout. **Fastify 5** API, **PostgreSQL 16**, **React 19** with Vite, **Zod** schemas shared by both sides, **Vitest** and **Playwright** tests, **GitHub Actions** CI, a multi-architecture **Docker** image, and **Caddy** for automatic HTTPS.

## Documentation

| Document | What it covers |
| --- | --- |
| [Self-hosting](docs/self-hosting.md) | Installers, phones on wifi, HTTPS, backups, updates, every setting, troubleshooting |
| [Insights](docs/insights.md) | How the order, expiry and slow-mover lists are worked out |
| [Architecture](docs/architecture.md) | How the pieces fit together and why |
| [Country packs](docs/country-packs.md) | How fiscal rules are organised and how to add a country |
| [Hosting the demo](docs/hosting-the-demo.md) | Running a public demo like the one above |
| [Roadmap](docs/roadmap.md) | What is done, what is left for later, and what is deliberately out of scope |
| [Contributing](CONTRIBUTING.md) | Local development, tests, releases |
| [Security](SECURITY.md) | Reporting a vulnerability |

## About this project

This is a portfolio project by [Alnoor](https://alnoor.bladd.dev), built to be a complete small product rather than a demo of one: a real installer, backups, an accessible interface, and a test suite that drives the app in a browser. The screenshots and the clip above are recorded from the running app by [`scripts/readme-media`](scripts/readme-media).

To be straight about where it stands: it is young software with no users to quote. It has over 400 API tests and more than 70 end-to-end browser tests, but no outside security review. Keep it behind HTTPS if it is on the internet, use a long password, and take backups. Reading invoices with AI can be wrong, which is why the checks and the review screen are the centre of the design.

## Development

```bash
npm ci
cp .env.example .env      # set DATABASE_URL to a PostgreSQL 13+ server
npm run dev               # API on :3000, web app on :5173
npm run typecheck && npm test
npm run e2e:install && npm run e2e
```

Set `DEMO_MODE=true` in `.env` to try the demo flow locally. More in [CONTRIBUTING.md](CONTRIBUTING.md).

## Disclaimer

This software reads purchase invoices to help you keep stock records. It does not issue invoices, file taxes or replace
your accountant, and AI reading can be wrong, which is why checking and review are part of the design. The sample invoices are made up.

## License

[MIT](LICENSE), copyright 2026 Alnoor.
