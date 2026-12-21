import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const RUN = join(here, '..', '.run');

export const OWNER = { email: 'owner@example.com', password: 'correct horse battery', shop: 'Mercearia Teste' };

/** The product the capture and insights tests rely on; the catalog tests create it. */
export const MILK = { name: 'Leite UHT meio-gordo 1 L', ean: '5601234567892' };

/** Where a fixture picture made by global-setup lives. */
export const fixture = (name: string): string => join(RUN, 'fixtures', name);

/** The first-run setup code, as printed in the server's output. */
export const setupCode = (app: string): string => readFileSync(join(RUN, `${app}.setup-code`), 'utf8').trim();

const AI = process.env.E2E_FAKE_AI_URL ?? 'http://127.0.0.1:4390';

/** The fake AI service: what to answer next, and what it was asked. */
export const fakeAi = {
  url: `${AI}/v1`,
  async reset() {
    await fetch(`${AI}/__reset`, { method: 'POST' });
  },
  async queue(...replies: unknown[]) {
    const texts = replies.map((reply) => (typeof reply === 'string' ? reply : JSON.stringify(reply)));
    await fetch(`${AI}/__queue`, { method: 'POST', body: JSON.stringify({ replies: texts }) });
  },
  async requests(): Promise<{ at: string; messages: { role: string; content: string }[] }[]> {
    return (await (await fetch(`${AI}/__requests`)).json()) as { at: string; messages: { role: string; content: string }[] }[];
  },
};

/** What the model would write for an invoice picture. Amounts are in euros, as printed. */
export interface AnswerLine {
  description: string;
  ean?: string | null;
  supplierCode?: string | null;
  quantity: number;
  unit?: string;
  unitPrice: number;
  vatRate: number;
  lineTotal?: number;
  expiryDate?: string | null;
}

export function invoiceAnswer(options: { number: string; date?: string; supplier?: string; taxId?: string; lines: AnswerLine[] }) {
  return {
    supplier: { name: options.supplier ?? 'Distribuidora Exemplo, Lda', taxId: options.taxId ?? '500000000' },
    document: { type: 'FT', number: options.number, date: options.date ?? '2026-03-14' },
    pricesIncludeVat: false,
    lines: options.lines.map((line) => ({
      description: line.description,
      supplierCode: line.supplierCode ?? null,
      ean: line.ean ?? null,
      quantity: line.quantity,
      unit: line.unit ?? 'un',
      unitPrice: line.unitPrice,
      vatRate: line.vatRate,
      lineTotal: line.lineTotal ?? Math.round(line.quantity * line.unitPrice * 100) / 100,
      expiryDate: line.expiryDate ?? null,
      confidence: 0.95,
    })),
  };
}

/** A calendar date this many days from today, as YYYY-MM-DD (Lisbon time, like the app). */
export function inDays(days: number): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(Date.now() + days * 86_400_000));
  return parts;
}

/** Fails with a readable list when the page has an accessibility problem (WCAG 2.2 AA, as far as axe can tell). */
export async function expectAccessible(page: Page, label: string) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  const summary = violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length}x, e.g. ${v.nodes[0]?.target.join(' ')})`);
  expect(summary, `Accessibility problems on ${label}`).toEqual([]);
}

/**
 * Every test also fails when the browser reports a problem: a script error, a blocked resource (a content security
 * policy violation, for one) or a console error. Failed requests that the app handles on purpose (a wrong password
 * is a 401) are not counted.
 */
export const test = base.extend<{ page: Page }>({
  page: async ({ page }, use) => {
    const problems: string[] = [];
    page.on('console', (message) => {
      if (!['error', 'warning'].includes(message.type())) return;
      const text = message.text();
      if (/^Failed to load resource: the server responded with a status of 4\d\d/.test(text)) return;
      problems.push(`${message.type()}: ${text}`);
    });
    page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
    await use(page);
    expect(problems, 'The browser reported problems').toEqual([]);
  },
});

export { expect };

/** Opens Settings and connects the shop to the fake AI service, the way an owner would with a real key. */
export async function connectFakeAi(page: Page) {
  await page.goto('/#/settings');
  await page.getByLabel('Provider').selectOption({ label: 'Other (OpenAI-compatible)' });
  await page.getByLabel('Model').fill('fake-model');
  await page.getByLabel('Address', { exact: true }).fill(fakeAi.url);
  await page.getByLabel('API key').fill('sk-test-key-1234');
  await page.getByRole('button', { name: 'Save and test' }).click();
  await expect(page.locator('.test-result')).toContainText('Works.');
}
