// CSV downloads: formatting, spreadsheet-formula safety, separators and tenant isolation. Needs TEST_DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { client, createOwner, createTestContext, signIn, TEST_DB_URL, type TestContext } from './helpers.js';

const describeDb = TEST_DB_URL ? describe : describe.skip;
const PASSWORD = 'correct horse battery';
const EAN = '4006381333931';

async function newOwner(ctx: TestContext, email: string) {
  await createOwner(ctx, { email, password: PASSWORD });
  return client(ctx.app, await signIn(ctx, email, PASSWORD));
}

/** The CSV body without the byte-order mark, split into rows. */
const rows = (body: string) => body.replace(/^\ufeff/, '').trimEnd().split('\r\n');

describeDb('CSV exports', () => {
  let ctx: TestContext;
  let api: Awaited<ReturnType<typeof newOwner>>;
  beforeAll(async () => {
    ctx = await createTestContext();
    api = await newOwner(ctx, 'csv@example.com');

    const milk = (await api.post('/api/products', { name: 'Leite "Meio-Gordo", 1L', ean: EAN, unit: 'unit', minStock: 6 })).json();
    await api.post('/api/stock/movements', { productId: milk.id, quantityDelta: 24, reason: 'adjustment', note: 'first count' });
    await api.post('/api/stock/movements', { productId: milk.id, quantityDelta: -5, reason: 'adjustment', note: '=HYPERLINK("http://evil.example","click")' });
    await api.post('/api/products', { name: '=cmd|\' /C calc\'!A0' });
    await api.post('/api/products', { name: 'Café' });
  });
  afterAll(async () => ctx?.close());

  it('sends a UTF-8 file with a byte-order mark so Excel reads accents', async () => {
    const response = await api.get('/api/export/stock.csv');
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(response.headers['content-disposition']).toBe('attachment; filename="stock.csv"');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body.charCodeAt(0)).toBe(0xfeff);
    expect(response.body).toContain('Café');
  });

  it('exports stock with quoting and live quantities', async () => {
    const lines = rows((await api.get('/api/export/stock.csv')).body);
    expect(lines[0]).toBe('name,barcode,unit,quantity,minimum,archived');
    expect(lines).toContain(`"Leite ""Meio-Gordo"", 1L",${EAN},unit,19,6,no`);
  });

  it('defuses text that a spreadsheet would run as a formula', async () => {
    const stock = (await api.get('/api/export/stock.csv')).body;
    expect(stock).toContain("'=cmd|' /C calc'!A0");
    expect(stock).not.toMatch(/(^|,)=cmd/m);

    const movements = (await api.get('/api/export/movements.csv')).body;
    expect(movements).toContain(`"'=HYPERLINK(""http://evil.example"",""click"")"`);
    expect(movements).not.toMatch(/,=HYPERLINK/);
  });

  it('writes negative quantities as plain numbers, not as defused text', async () => {
    const lines = rows((await api.get('/api/export/movements.csv')).body);
    expect(lines[0]).toBe('date,product,barcode,change,reason,note');
    expect(lines.some((line) => /,-5,adjustment,/.test(line))).toBe(true);
  });

  it('uses semicolons on request, as Excel in Portugal expects', async () => {
    const lines = rows((await api.get('/api/export/stock.csv?separator=semicolon')).body);
    expect(lines[0]).toBe('name;barcode;unit;quantity;minimum;archived');
    // The comma inside the name no longer needs quoting; the quotes do.
    expect(lines).toContain(`Leite "Meio-Gordo", 1L`.replace(/"/g, '""').replace(/^/, '"').concat(`";${EAN};unit;19;6;no`));
  });

  it('rejects an unknown separator', async () => {
    expect((await api.get('/api/export/stock.csv?separator=tab')).statusCode).toBe(400);
  });

  it('exports products', async () => {
    const lines = rows((await api.get('/api/export/products.csv')).body);
    expect(lines[0]).toBe('name,barcode,unit,minimum,archived');
    expect(lines.length).toBe(4);
  });

  it('only includes the signed-in shop', async () => {
    const other = await newOwner(ctx, 'other-csv@example.com');
    for (const file of ['stock', 'products', 'movements']) {
      const lines = rows((await other.get(`/api/export/${file}.csv`)).body);
      expect(lines, file).toHaveLength(1); // the header only
    }
  });

  it('marks archived products', async () => {
    const product = (await api.post('/api/products', { name: 'Old item' })).json();
        await api.post('/api/stock/movements', { productId: product.id, quantityDelta: 3, reason: 'adjustment' });
    expect((await api.patch(`/api/products/${product.id}`, { archived: true })).statusCode).toBe(200);
    const lines = rows((await api.get('/api/export/products.csv')).body);
    expect(lines.find((l) => l.startsWith('Old item'))).toMatch(/,yes$/);
  });
});
