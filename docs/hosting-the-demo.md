# Hosting the demo

How the public demo is run, and how to run your own. Most people only need [Self-hosting](self-hosting.md).

The demo is the normal app with `DEMO_MODE=true`: each visitor gets a private sandbox shop with sample data that deletes itself
(see `DEMO_TTL_MINUTES`). Nothing a visitor types is kept, and visitors cannot enter an AI key.

## What to run

| Part | Free option | Notes |
| --- | --- | --- |
| The app | Any host that runs a Docker image or Node 22 | Free web services usually fall asleep when idle, so the first visit takes about a minute |
| Database | A free PostgreSQL 13+ | Pick one that does not expire; some free databases are deleted after a month |

Settings for the app:

```
DEMO_MODE=true
DATABASE_URL=postgres://…            # the free database
PUBLIC_URL=https://example.com/demo/invoice-to-stock/
TRUST_PROXY=true                     # when a proxy or the host sits in front of it
```

## The sample invoices

A demo visitor has no AI key and cannot add one, so the demo ships three made-up invoices (a clean one, one with a price
the "AI" misread, and one with best-before dates and a product the shop does not have yet). They show the whole flow
without calling any AI service:

- Each picture has a real, scannable QR code in the Portuguese format. The supplier names and tax numbers are invented, and
  the picture says so at the bottom.
- When a demo visitor scans one, the reading is replayed from a saved answer (`apps/api/src/samples/data.ts`). The saved text goes through the
  same parsing, matching and QR checks as a live answer. A visitor's own photo still has its QR code read, but gets no lines, and
  the app says why.
- The pictures are committed in `apps/api/sample-invoices/` and copied into the Docker image. To change a sample, edit
  `data.ts` and run `npx tsx apps/api/scripts/make-sample-invoices.mts`. The tests check that the picture, the QR code and the
  saved reading still agree.
- **Dates on the pictures do not move.** The three invoices are dated December 2026 and sample 3 prints best-before dates
  in January 2027. The demo keeps working after that, but the invoices start to look old and the "best before" warnings
  in the demo age. Before then, change `date` and `expiryDate` in `data.ts`, run the script above (it redraws the
  pictures, and the lookup by picture fingerprint follows by itself), run the tests and redeploy.

## Putting the demo inside another website

To serve the demo at `https://example.com/demo/invoice-to-stock/` while it runs somewhere else, the website passes that
folder through to the app **without changing the path**. The app knows its folder from `PUBLIC_URL` (or `BASE_PATH`), so
`/demo/invoice-to-stock` and everything under it reaches the app, and the rest of the website is untouched.

Examples. Replace the address with where the app runs.

**nginx**

```nginx
location /demo/invoice-to-stock {
    proxy_pass https://demo-app.example.net;   # no path after the address: the path is passed on unchanged
    proxy_ssl_server_name on;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

**Caddy**

```caddy
handle /demo/invoice-to-stock* {
    reverse_proxy https://demo-app.example.net {
        header_up Host {upstream_hostport}
    }
}
```

**Node (Express with http-proxy-middleware)**, mounted at the root so the path stays whole:

```js
app.use(createProxyMiddleware({
  target: 'https://demo-app.example.net',
  changeOrigin: true,
  pathFilter: '/demo/invoice-to-stock',
}));
```

**Netlify** (`_redirects`; status 200 makes it a proxy):

```
/demo/invoice-to-stock/*  https://demo-app.example.net/demo/invoice-to-stock/:splat  200
```

**Vercel** (`vercel.json`):

```json
{ "rewrites": [{ "source": "/demo/invoice-to-stock/:path*", "destination": "https://demo-app.example.net/demo/invoice-to-stock/:path*" }] }
```

Check your host's own documentation for the exact syntax. If proxying is not possible, link straight to the app's own address instead.
The app works the same at the root of its own address; leave `PUBLIC_URL` without a path.

### Things to know when sharing a website

- **Same address, same browser permissions.** The demo's pages are served from the website's address. Headers the website adds
  to every response (a Content-Security-Policy or Permissions-Policy) apply to the demo too, so exclude `/demo/` from any
  policy that would block scripts, styles or the camera. The app sends its own strict policy.
- **The sign-in cookie is limited to the demo's folder**, so the rest of the website never receives it.
- **Health checks** stay at `/api/health` on the app's own address, whatever the folder.
- The app must be opened as `/demo/invoice-to-stock/` (with the closing slash). Without it, the app sends a redirect to add it.
