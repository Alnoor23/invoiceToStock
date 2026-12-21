// Draws docs/media/banner.png and docs/media/social-preview.png from banner.html and social.html.
//   node scripts/readme-media/brand.mjs
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', '..', 'docs', 'media');
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'], ...(process.env.E2E_CHROME_PATH ? { executablePath: process.env.E2E_CHROME_PATH } : {}) });

async function draw(file, width, height, scale, target) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale });
  const page = await context.newPage();
  await page.goto(pathToFileURL(join(here, file)).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(out, target), clip: { x: 0, y: 0, width, height } });
  await context.close();
}

await draw('banner.html', 1280, 360, 2, 'banner.png');
// GitHub wants exactly 1280 x 640 for the link preview, and under 1 MB.
await draw('social.html', 1280, 640, 1, 'social-preview.png');
await browser.close();
