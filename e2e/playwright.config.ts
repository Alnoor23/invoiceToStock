import { defineConfig, devices } from '@playwright/test';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const run = join(here, '.run');

export const OWNER_URL = 'http://127.0.0.1:4301';
export const DEMO_URL = 'http://127.0.0.1:4302';
export const FOLDER_URL = 'http://127.0.0.1:4303';
export const FAKE_AI_URL = 'http://127.0.0.1:4390';
export const OWNER_STATE = join(run, 'owner-state.json');

// Locally Playwright can use a browser that is already installed (E2E_CHROME_PATH); in CI it uses its own Chromium.
const own = process.env.E2E_CHROME_PATH ? { executablePath: process.env.E2E_CHROME_PATH, args: ['--no-sandbox'] } : {};

const desktop = { ...devices['Desktop Chrome'], launchOptions: { ...own } };

/** A service the tests start and wait for; it is stopped when the run ends. */
const service = (command: string, url: string) => ({
  command,
  url,
  timeout: 90_000,
  reuseExistingServer: false,
  gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 5_000 },
  stdout: 'pipe' as const,
});

export default defineConfig({
  testDir: './tests',
  outputDir: join(run, 'results'),
  globalSetup: './support/global-setup.ts',
  // One database per app, shared by the tests that use it, so tests run one at a time and in file order.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['github'], ['html', { outputFolder: join(here, 'report'), open: 'never' }]] : [['list']],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure', locale: 'en-GB', timezoneId: 'Europe/Lisbon' },

  webServer: [
    service('node support/fake-ai.mjs 4390', `${FAKE_AI_URL}/__health`),
    // A shop owner's install. The AI is set up through Settings during the tests, as a person would.
    service('node support/start-app.mjs owner 4301', `${OWNER_URL}/api/health`),
    // The public demo.
    service('node support/start-app.mjs demo 4302 DEMO_MODE=true', `${DEMO_URL}/api/health`),
    // The demo served from a folder of a bigger site, as it will be on the portfolio.
    service('node support/start-app.mjs folder 4303 DEMO_MODE=true BASE_PATH=/demo/invoice-to-stock', `${FOLDER_URL}/demo/invoice-to-stock/api/health`),
  ],

  projects: [
    // First run: the setup screen, then sign-in. Saves the signed-in browser state for the other owner projects.
    { name: 'setup', testMatch: /owner-00-setup\.spec\.ts/, use: { ...desktop, baseURL: OWNER_URL } },
    {
      name: 'owner',
      dependencies: ['setup'],
      testMatch: /owner-(?!00-)\d\d-.*\.spec\.ts/,
      use: { ...desktop, baseURL: OWNER_URL, storageState: OWNER_STATE },
    },
    {
      // Chromium's fake webcam shows a picture of an invoice QR code, so live scanning can be tested for real.
      name: 'camera',
      dependencies: ['owner'],
      testMatch: /camera\.spec\.ts/,
      use: {
        ...desktop,
        baseURL: OWNER_URL,
        storageState: OWNER_STATE,
        permissions: ['camera'],
        launchOptions: {
          ...own,
          args: [
            ...(own.args ?? []),
            '--use-fake-ui-for-media-stream',
            '--use-fake-device-for-media-stream',
            `--use-file-for-fake-video-capture=${join(run, 'fixtures', 'camera.mjpeg')}`,
          ],
        },
      },
    },
    { name: 'demo', testMatch: /demo-\d\d-.*\.spec\.ts/, use: { ...desktop, baseURL: DEMO_URL } },
    { name: 'folder', testMatch: /folder\.spec\.ts/, use: { ...desktop, baseURL: `${FOLDER_URL}/demo/invoice-to-stock/` } },
  ],
});
