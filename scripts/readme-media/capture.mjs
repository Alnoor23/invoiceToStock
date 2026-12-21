// Takes the README's screenshots and records its demo clip from the real, built app. Nothing is mocked or drawn by hand.
//
//   npm run build
//   E2E_ADMIN_DATABASE_URL=postgres://postgres:postgres@localhost:5432/postgres node scripts/readme-media/capture.mjs [shots|video|all]
//
// It starts a demo server and a normal (owner) server on spare ports, drives them with a browser, and writes into
// docs/media. Needs Chrome (set E2E_CHROME_PATH) or Playwright's own browser, and ffmpeg for the clip.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const out = join(root, 'docs', 'media');
const work = join(root, 'e2e', '.run', 'media');
mkdirSync(out, { recursive: true });
mkdirSync(work, { recursive: true });

const what = process.argv[2] ?? 'all';
const DEMO = 'http://127.0.0.1:4311';
const OWNER = 'http://127.0.0.1:4312';
const launch = { headless: true, args: ['--no-sandbox'], ...(process.env.E2E_CHROME_PATH ? { executablePath: process.env.E2E_CHROME_PATH } : {}) };

// ---- Servers -----------------------------------------------------------------------------------------------------
const children = [];
function start(name, port, ...settings) {
  const child = spawn(process.execPath, [join(root, 'e2e/support/start-app.mjs'), name, String(port), ...settings], { stdio: 'ignore' });
  children.push(child);
}
async function waitFor(url) {
  for (let i = 0; i < 90; i++) {
    try {
      if ((await fetch(`${url}/api/health`)).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${url} did not start`);
}
function stopAll() {
  for (const child of children) child.kill('SIGTERM');
}
process.on('exit', stopAll);

start('mediademo', 4311, 'DEMO_MODE=true');
start('mediaowner', 4312);
await Promise.all([waitFor(DEMO), waitFor(OWNER)]);

const browser = await chromium.launch(launch);
const settle = (ms) => new Promise((r) => setTimeout(r, ms));
const save = (page, file, options = {}) => page.screenshot({ path: join(out, file), ...options });

async function openDemo(page) {
  await page.goto(`${DEMO}/`);
  await page.getByRole('button', { name: 'Open the demo shop' }).click();
  await page.getByRole('heading', { name: 'Stock', level: 1 }).waitFor();
  await page.locator('.attention').waitFor();
}
/** Clears toasts and scrolls to the top, so a screenshot shows the page the way someone arriving on it sees it. */
async function tidy(page, { toSeal = false } = {}) {
  for (const close of await page.locator('.toast button').all()) await close.click().catch(() => {});
  await page.getByText('Saving in a moment…').waitFor({ state: 'detached', timeout: 10_000 }).catch(() => {});
  await page.evaluate((toSeal) => {
    const seal = document.querySelector('.seal');
    window.scrollTo(0, toSeal && seal ? seal.getBoundingClientRect().top + window.scrollY - 24 : 0);
  }, toSeal);
  await settle(450);
}
async function confirmSuggestions(page) {
  const yes = page.getByRole('button', { name: /Yes, this one/ });
  while ((await yes.count()) > 0) await yes.first().click();
}
async function openSample(page, title) {
  await page.goto(`${DEMO}/#/scan`);
  await page.getByRole('button', { name: `Open this invoice (${title})` }).click();
  await page.getByRole('heading', { name: 'Check the invoice', level: 1 }).waitFor({ timeout: 30_000 });
}

// ---- Screenshots -------------------------------------------------------------------------------------------------
async function screenshots() {
  const desktop = { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 };
  for (const scheme of ['light', 'dark']) {
    const context = await browser.newContext({ ...desktop, colorScheme: scheme });
    const page = await context.newPage();
    await openDemo(page);
    await settle(400);
    await save(page, `stock-${scheme}.png`);
    if (scheme === 'light') {
      await page.goto(`${DEMO}/#/scan`);
      await page.getByRole('button', { name: /Open this invoice/ }).first().waitFor();
      await settle(400);
      await save(page, 'scan.png');

      await page.goto(`${DEMO}/#/insights`);
      await page.locator('.insight-row').first().waitFor();
      await page.getByRole('button', { name: 'Write a short summary' }).click();
      await page.locator('.digest-text').waitFor();
      await settle(400);
      await save(page, 'insights.png');

      await openSample(page, 'A price the AI misread');
      await confirmSuggestions(page);
      await tidy(page);
      await save(page, 'review-mismatch.png');
      const beer = page.locator('.line', { hasText: 'Cerveja' }).first();
      await beer.getByLabel('Price each (€)').fill('0,52');
      await page.locator('.seal-title', { hasText: 'Matches the invoice code' }).waitFor();
      await tidy(page);
      await save(page, 'review-match.png');
    } else {
      await page.goto(`${DEMO}/#/insights`);
      await page.locator('.insight-row').first().waitFor();
      await settle(400);
      await save(page, 'insights-dark.png');
    }
    await context.close();
  }

  // The phone: a shop owner holds it in the aisle.
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'light' });
  const p = await phone.newPage();
  await openDemo(p);
  await settle(400);
  await save(p, 'phone-stock.png');
  await p.goto(`${DEMO}/#/scan`);
  await p.getByRole('button', { name: /Open this invoice/ }).first().waitFor();
  await settle(400);
  await save(p, 'phone-scan.png');
  await openSample(p, 'A price the AI misread');
  await confirmSuggestions(p);
  await tidy(p, { toSeal: true });
  await save(p, 'phone-review.png');
  await p.goto(`${DEMO}/#/insights`);
  await p.locator('.insight-row').first().waitFor();
  await settle(400);
  await save(p, 'phone-insights.png');
  await phone.close();

  // Settings of a real installation: set up the owner account first, as a shop owner would.
  const context = await browser.newContext({ ...desktop, colorScheme: 'light' });
  const page = await context.newPage();
  await page.goto(`${OWNER}/`);
  await page.getByLabel('Setup code').fill(readFileSync(join(root, 'e2e/.run/mediaowner.setup-code'), 'utf8').trim());
  await page.getByLabel('Shop name').fill('Mercearia Girassol');
  await page.getByLabel('Your email').fill('owner@example.com');
  await page.getByLabel('Password', { exact: true }).fill('correct horse battery');
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('heading', { name: 'Stock', level: 1 }).waitFor();
  await page.goto(`${OWNER}/#/settings`);
  await page.getByRole('heading', { name: 'AI invoice reading' }).waitFor();
  await page.locator('#faq-free-key summary').click();
  await page.evaluate(() => window.scrollTo(0, document.getElementById('ai-title').getBoundingClientRect().top + window.scrollY - 40));
  await settle(500);
  await save(page, 'settings.png');
  await context.close();
}

// ---- The clip ----------------------------------------------------------------------------------------------------
const cursor = `
(() => {
  const start = () => {
    const arrow = document.createElement('div');
    arrow.setAttribute('aria-hidden', 'true');
    arrow.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;opacity:0;transition:opacity .2s';
    arrow.innerHTML = '<svg width="26" height="26" viewBox="0 0 22 22"><path d="M3 2l14 8-6 1.8L8.5 18z" fill="#16222b" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    document.body.appendChild(arrow);
    addEventListener('mousemove', (e) => { arrow.style.opacity = '1'; arrow.style.transform = 'translate(' + e.clientX + 'px,' + e.clientY + 'px)'; }, true);
    addEventListener('mousedown', (e) => {
      const ring = document.createElement('div');
      ring.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;width:14px;height:14px;border-radius:50%;border:3px solid #1f4e9c;left:' + (e.clientX - 7) + 'px;top:' + (e.clientY - 7) + 'px;transition:transform .45s ease-out,opacity .45s ease-out';
      document.body.appendChild(ring);
      requestAnimationFrame(() => { ring.style.transform = 'scale(3)'; ring.style.opacity = '0'; });
      setTimeout(() => ring.remove(), 600);
    }, true);
  };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
})();`;

async function clip() {
  const size = { width: 1100, height: 700 };
  const frameDir = join(work, 'frames');
  rmSync(frameDir, { recursive: true, force: true });
  mkdirSync(frameDir, { recursive: true });
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 1, colorScheme: 'light' });
  await context.addInitScript(cursor);
  const page = await context.newPage();

  // Chrome's own screencast, so no extra video tool is needed: it sends a picture whenever the screen changes.
  const frames = [];
  const cdp = await context.newCDPSession(page);
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    frames.push({ data, at: metadata.timestamp });
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 88, maxWidth: size.width, maxHeight: size.height, everyNthFrame: 1 });
  let at = { x: 40, y: 40 };

  const glide = async (x, y) => {
    const steps = 26;
    const from = at;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      await page.mouse.move(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
      await settle(16);
    }
    at = { x, y };
  };
  const aim = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    await glide(box.x + Math.min(box.width / 2, 120), box.y + box.height / 2);
  };
  const press = async (locator) => {
    await aim(locator);
    await settle(150);
    await page.mouse.down();
    await settle(80);
    await page.mouse.up();
  };

  page.on('pageerror', (e) => console.log('page error:', e.message));
  const lookAtFailure = async (error) => {
    await page.screenshot({ path: join(work, 'failure.png') }).catch(() => {});
    throw error;
  };
  try {
  await page.goto(`${DEMO}/`);
  await settle(1800);
  await press(page.getByRole('button', { name: 'Open the demo shop' }));
  await page.locator('.attention').waitFor();
  await settle(2200);

  await press(page.getByRole('link', { name: 'Scan', exact: true }));
  await page.getByRole('button', { name: /Open this invoice/ }).first().waitFor();
  await settle(1600);

  await press(page.getByRole('button', { name: 'Open this invoice (A price the AI misread)' }));
  await page.getByRole('heading', { name: 'Check the invoice', level: 1 }).waitFor({ timeout: 30_000 });
  await settle(2600);

  const yes = page.getByRole('button', { name: /Yes, this one/ });
  while ((await yes.count()) > 0) {
    await press(yes.first());
    await settle(450);
  }
  await settle(900);

  const price = page.locator('.line', { hasText: 'Cerveja' }).first().getByLabel('Price each (€)');
  await press(price);
  await page.keyboard.press('Control+A');
  await page.keyboard.type('0,52', { delay: 220 });
  await page.locator('.seal-title', { hasText: 'Matches the invoice code' }).waitFor();
  await settle(2200);

  await press(page.getByRole('button', { name: 'Add to stock' }));
  await page.locator('.toast', { hasText: 'Added 3 lines to stock.' }).waitFor();
  await settle(1500);
  await press(page.getByRole('link', { name: 'See stock' }));
  await page.getByRole('row', { name: /Cerveja lager 33 cl/ }).waitFor();
  await settle(2400);

  await press(page.getByRole('link', { name: 'Insights', exact: true }));
  await page.locator('.insight-row').first().waitFor();
  await settle(2600);

  } catch (error) {
    await lookAtFailure(error);
  }
  await cdp.send('Page.stopScreencast');
  await context.close();

  // Each picture is shown until the next one arrived.
  const list = [];
  frames.forEach((frame, i) => {
    const name = `f${String(i).padStart(5, '0')}.jpg`;
    writeFileSync(join(frameDir, name), Buffer.from(frame.data, 'base64'));
    const next = frames[i + 1]?.at;
    const seconds = next === undefined ? 2 : Math.max(0.01, next - frame.at);
    list.push(`file '${name}'`, `duration ${seconds.toFixed(3)}`);
  });
  list.push(`file 'f${String(frames.length - 1).padStart(5, '0')}.jpg'`); // the concat list needs the last picture twice
  writeFileSync(join(frameDir, 'frames.txt'), list.join('\n') + '\n');
  const source = ['-f', 'concat', '-safe', '0', '-i', join(frameDir, 'frames.txt')];

  const mp4 = join(out, 'demo.mp4');
  const gif = join(out, 'demo.gif');
  const ff = (args) => {
    const result = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' });
    if (result.status !== 0) throw new Error('ffmpeg failed');
  };
  ff([...source, '-vf', 'fps=25,scale=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', mp4]);
  ff([
    ...source,
    '-vf', 'fps=10,scale=860:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
    '-loop', '0', gif,
  ]);
}

try {
  if (what === 'shots' || what === 'all') await screenshots();
  if (what === 'video' || what === 'all') await clip();
} finally {
  await browser.close();
  stopAll();
}
console.log('Done:', readdirSync(out).join(', '));
