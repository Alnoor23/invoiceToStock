// Scanning, reviewing and posting invoices through the HTTP API, with a fake AI provider. Needs TEST_DATABASE_URL.
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildAtQrText } from '@invoice-to-stock/shared';
import { client, createOwner, createTestContext, signIn, TEST_DB_URL, type TestContext } from './helpers.js';
import { makePhoto } from './fixtures/photo.js';

const describeDb = TEST_DB_URL ? describe : describe.skip;
const PASSWORD = 'correct horse battery';
const JPEG = { 'content-type': 'image/jpeg' };

// ---- A fake AI provider: an OpenAI-style server whose answers the tests control ----

interface FakeAi {
  url: string;
  reply: { status: number; content: string };
  requests: { body: { messages: { role: string; content: unknown }[] } }[];
  close(): Promise<void>;
}

async function startFakeAi(): Promise<FakeAi> {
  const fake = { reply: { status: 200, content: '{}' }, requests: [] as FakeAi['requests'] } as FakeAi;
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      fake.requests.push({ body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
      res.writeHead(fake.reply.status, { 'content-type': 'application/json' });
      res.end(fake.reply.status === 200 ? JSON.stringify({ choices: [{ message: { content: fake.reply.content } }] }) : JSON.stringify({ error: { message: 'nope' } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  fake.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  fake.close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return fake;
}

const EAN_MILK = '5601234567892';

const qrFor = (docNumber: string, extra: Partial<Parameters<typeof buildAtQrText>[0]> = {}) =>
  buildAtQrText({
    issuerTaxId: '500000000',
    date: '2026-03-14',
    docNumber,
    atcud: 'ABCD1234-1',
    reducedBaseCents: 1488,
    normalBaseCents: 1440,
    ...extra,
  });

const photoFor = (docNumber: string, extra: Partial<Parameters<typeof buildAtQrText>[0]> = {}) => makePhoto(qrFor(docNumber, extra), {});

/** What the AI says it read: matches the amounts in qrFor() exactly. */
const aiAnswer = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    supplier: { name: 'Distribuidora Exemplo, Lda', taxId: '500000000' },
    document: { type: 'FT', number: 'FT 2026/1', date: '2026-03-14' },
    pricesIncludeVat: false,
    lines: [
      { description: 'Leite UHT meio gordo 1L', supplierCode: 'LT01', ean: EAN_MILK, quantity: 24, unit: 'un', unitPrice: 0.62, vatRate: 6, lineTotal: 14.88, expiryDate: '2026-09-30', confidence: 0.97 },
      { description: 'Água 1.5L', supplierCode: 'AG15', ean: null, quantity: 6, unit: 'cx', unitPrice: 2.4, vatRate: 23, lineTotal: 14.4, expiryDate: null, confidence: 0.9 },
    ],
    ...overrides,
  });

async function newShop(ctx: TestContext, email = `${randomUUID().slice(0, 8)}@example.com`) {
  const { workspaceId } = await createOwner(ctx, { email, password: PASSWORD });
  const api = client(ctx.app, await signIn(ctx, email, PASSWORD));
  return { workspaceId, api, cookie: await signIn(ctx, email, PASSWORD) };
}
type Shop = Awaited<ReturnType<typeof newShop>>;

async function addProduct(shop: Shop, body: Record<string, unknown>) {
  const response = await shop.api.post('/api/products', body);
  expect(response.statusCode).toBe(201);
  return response.json() as { id: string; name: string };
}

async function stockOf(ctx: TestContext, productId: string): Promise<number> {
  const { rows } = await ctx.pool.query('SELECT COALESCE(sum(quantity_delta), 0)::float AS q FROM stock_movements WHERE product_id = $1', [productId]);
  return rows[0].q as number;
}

/** The lines of an invoice as the PUT endpoint wants them back, with the wanted changes applied. */
function linesFrom(detail: { lines: Record<string, unknown>[] }, change: (line: Record<string, unknown>, i: number) => Record<string, unknown> = (l) => l) {
  return {
    lines: detail.lines.map((l, i) =>
      change(
        {
          id: l.id,
          description: l.description,
          supplierCode: l.supplierCode,
          ean: l.ean,
          quantity: l.quantity,
          unit: l.unit,
          unitPrice: l.unitPrice,
          vatRate: l.vatRate,
          lineTotalCents: l.lineTotalCents,
          packSize: l.packSize,
          expiryDate: l.expiryDate,
          productId: l.productId,
          skipped: l.skipped,
          confirmed: l.confirmed,
        },
        i,
      ),
    ),
  };
}

// ---- With AI ----

describeDb('invoice capture with an AI provider', () => {
  let ctx: TestContext;
  let ai: FakeAi;
  beforeAll(async () => {
    ai = await startFakeAi();
    ctx = await createTestContext({ AI_PROVIDER: 'openai-compatible', AI_MODEL: 'fake-model', AI_BASE_URL: ai.url });
  });
  afterAll(async () => {
    await ctx?.close();
    await ai?.close();
  });

  const scan = (shop: Shop, photo: Buffer) => shop.api.post('/api/invoices/scan', photo, JPEG);

  it('requires a signed-in user for every route', async () => {
    const id = randomUUID();
    for (const [method, url] of [
      ['GET', '/api/invoices'],
      ['GET', `/api/invoices/${id}`],
      ['GET', `/api/invoices/${id}/pages/1/image`],
      ['POST', '/api/invoices/scan'],
      ['POST', '/api/invoices/qr'],
      ['POST', '/api/invoices/manual'],
      ['POST', `/api/invoices/${id}/pages`],
      ['POST', `/api/invoices/${id}/extract`],
      ['PATCH', `/api/invoices/${id}`],
      ['PUT', `/api/invoices/${id}/lines`],
      ['POST', `/api/invoices/${id}/post`],
      ['DELETE', `/api/invoices/${id}`],
    ] as const) {
      const response = await ctx.app.inject({ method, url });
      expect(response.statusCode, `${method} ${url}`).toBe(401);
    }
  });

  it('turns a photo into a draft: QR header, AI lines, products matched, lines checked against the code', async () => {
    const shop = await newShop(ctx);
    const milk = await addProduct(shop, { name: 'Leite UHT meio gordo 1L', ean: EAN_MILK });
    await addProduct(shop, { name: 'Água 1.5L' });
    ai.reply = { status: 200, content: aiAnswer() };
    ai.requests.length = 0;

    const response = await scan(shop, await photoFor('FT 2026/1'));
    expect(response.statusCode).toBe(201);
    const { invoice, found, notice } = response.json();
    expect(found).toEqual({ qr: true, lines: 2 });
    expect(notice).toBeNull();
    expect(invoice).toMatchObject({
      status: 'draft',
      source: 'photo',
      docType: 'FT',
      docNumber: 'FT 2026/1',
      issueDate: '2026-03-14',
      supplierName: 'Distribuidora Exemplo, Lda',
      supplierTaxId: '500000000',
      atcud: 'ABCD1234-1',
      lineCount: 2,
      verified: true,
      stockEffect: 'in',
    });
    expect(invoice.pages).toHaveLength(1);
    expect(invoice.qr.grossTotalCents).toBe(3348);
    expect(invoice.verification.status).toBe('match');

    const [leite, agua] = invoice.lines;
    expect(leite).toMatchObject({ productId: milk.id, matchMethod: 'ean', productName: 'Leite UHT meio gordo 1L', expiryDate: '2026-09-30', lineTotalCents: 1488, quantity: 24 });
    // A name match is only a suggestion until a person confirms it.
    expect(agua).toMatchObject({ matchMethod: 'fuzzy', confirmed: false });
    expect(invoice.canPost).toBe(false);
    expect(invoice.issues.map((i: { code: string }) => i.code)).toContain('line_suggested');

    // The AI saw the picture and the QR facts, but never the totals.
    const sent = ai.requests[0]!.body.messages.map((m) => JSON.stringify(m.content)).join(' ');
    expect(sent).toContain('data:image/jpeg;base64');
    expect(sent).toContain('FT 2026/1');
    expect(sent).not.toContain('33.48');
  });

  it('posts a reviewed invoice to stock, learns the supplier codes, and keeps the record', async () => {
    const shop = await newShop(ctx);
    const milk = await addProduct(shop, { name: 'Leite UHT meio gordo 1L', ean: EAN_MILK });
    const water = await addProduct(shop, { name: 'Água 1.5L' });
    ai.reply = { status: 200, content: aiAnswer() };

    const draft = (await scan(shop, await photoFor('FT 2026/2'))).json().invoice;
    // Water comes in cases of 6 bottles.
    const reviewed = await shop.api.put(`/api/invoices/${draft.id}/lines`, linesFrom(draft, (l, i) => (i === 1 ? { ...l, confirmed: true, packSize: 6 } : l)));
    expect(reviewed.statusCode).toBe(200);
    expect(reviewed.json().canPost).toBe(true);
    expect(reviewed.json().lines[1]).toMatchObject({ matchMethod: 'fuzzy', confirmed: true, packSize: 6 });

    const posted = await shop.api.post(`/api/invoices/${draft.id}/post`, {});
    expect(posted.statusCode).toBe(200);
    expect(posted.json()).toMatchObject({ status: 'posted', canPost: false, verified: true });
    expect(posted.json().postedAt).toBeTruthy();

    expect(await stockOf(ctx, milk.id)).toBe(24);
    expect(await stockOf(ctx, water.id)).toBe(36);

    const { rows: movements } = await ctx.pool.query(
      `SELECT m.reason, m.note, to_char(m.expiry_date, 'YYYY-MM-DD') AS expiry, p.name
         FROM stock_movements m JOIN products p ON p.id = m.product_id WHERE m.workspace_id = $1 ORDER BY m.id`,
      [shop.workspaceId],
    );
    expect(movements).toEqual([
      { reason: 'invoice', note: 'Invoice FT 2026/2', expiry: '2026-09-30', name: 'Leite UHT meio gordo 1L' },
      { reason: 'invoice', note: 'Invoice FT 2026/2', expiry: null, name: 'Água 1.5L' },
    ]);

    // The supplier was created from the invoice and the codes were learned, pack size included.
    const { rows: aliases } = await ctx.pool.query('SELECT supplier_code, pack_size::float AS pack FROM product_aliases WHERE workspace_id = $1 ORDER BY supplier_code', [shop.workspaceId]);
    expect(aliases).toEqual([{ supplier_code: 'AG15', pack: 6 }, { supplier_code: 'LT01', pack: 1 }]);
    const { rows: suppliers } = await ctx.pool.query('SELECT name, tax_id FROM suppliers WHERE workspace_id = $1', [shop.workspaceId]);
    expect(suppliers).toEqual([{ name: 'Distribuidora Exemplo, Lda', tax_id: '500000000' }]);

    const { rows: record } = await ctx.pool.query('SELECT status, total_net_cents::int AS net, total_vat_cents::int AS vat, total_gross_cents::int AS gross, qr_verified FROM invoices WHERE id = $1', [draft.id]);
    expect(record[0]).toEqual({ status: 'approved', net: 2928, vat: 420, gross: 3348, qr_verified: true });

    // Next invoice from the same supplier: the codes are recognised, and the water already counts 6 per case.
    ai.reply = { status: 200, content: aiAnswer({ lines: [{ description: 'AGUA MINERAL 1,5 L', supplierCode: 'AG15', quantity: 2, unitPrice: 2.4, vatRate: 23 }] }) };
    const next = (await scan(shop, await photoFor('FT 2026/3', { reducedBaseCents: 0, normalBaseCents: 480 }))).json().invoice;
    expect(next.lines[0]).toMatchObject({ productId: water.id, matchMethod: 'supplier_code', packSize: 6, confirmed: false });
    expect(next.canPost).toBe(true);
  });

  it('refuses to post twice, to edit what is posted, or to scan the same invoice again', async () => {
    const shop = await newShop(ctx);
    await addProduct(shop, { name: 'Leite UHT meio gordo 1L', ean: EAN_MILK });
    await addProduct(shop, { name: 'Água 1.5L' });
    ai.reply = { status: 200, content: aiAnswer() };
    const draft = (await scan(shop, await photoFor('FT 2026/4'))).json().invoice;
    await shop.api.put(`/api/invoices/${draft.id}/lines`, linesFrom(draft, (l) => ({ ...l, confirmed: true })));
    expect((await shop.api.post(`/api/invoices/${draft.id}/post`, {})).statusCode).toBe(200);

    const again = await shop.api.post(`/api/invoices/${draft.id}/post`, {});
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe('not_a_draft');
    expect((await shop.api.patch(`/api/invoices/${draft.id}`, { docNumber: 'X' })).statusCode).toBe(409);
    expect((await shop.api.put(`/api/invoices/${draft.id}/lines`, { lines: [] })).statusCode).toBe(409);
    expect((await shop.api.delete(`/api/invoices/${draft.id}`)).statusCode).toBe(409);

    // The same invoice photographed again (a different picture of the same document).
    const retake = await makePhoto(qrFor('FT 2026/4'), { rotateDegrees: 3 });
    const duplicate = await scan(shop, retake);
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json()).toMatchObject({ error: 'duplicate_invoice', existingId: draft.id, existingStatus: 'posted' });
    expect(duplicate.json().message).toContain('already in your stock records');
    // Nothing was left behind by the refused scan.
    const list = (await shop.api.get('/api/invoices')).json();
    expect(list.total).toBe(1);
  });

  it('refuses the very same photo twice', async () => {
    const shop = await newShop(ctx);
    ai.reply = { status: 200, content: aiAnswer() };
    const photo = await photoFor('FT 2026/5');
    const first = await scan(shop, photo);
    expect(first.statusCode).toBe(201);
    const second = await scan(shop, photo);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ error: 'duplicate_photo', existingId: first.json().invoice.id, existingStatus: 'draft' });
  });

  it('lets a scan be done again once the first draft is deleted', async () => {
    const shop = await newShop(ctx);
    ai.reply = { status: 200, content: aiAnswer() };
    const photo = await photoFor('FT 2026/6');
    const first = (await scan(shop, photo)).json().invoice;
    expect((await shop.api.delete(`/api/invoices/${first.id}`)).statusCode).toBe(204);
    expect((await shop.api.get(`/api/invoices/${first.id}`)).statusCode).toBe(404);
    const { rows } = await ctx.pool.query('SELECT count(*)::int AS n FROM invoice_files WHERE workspace_id = $1', [shop.workspaceId]);
    expect(rows[0].n).toBe(0);
    expect((await scan(shop, photo)).statusCode).toBe(201);
  });

  it('keeps the draft and says why when the AI cannot be reached or is refused', async () => {
    const shop = await newShop(ctx);
    ai.reply = { status: 401, content: '' };
    const response = await scan(shop, await photoFor('FT 2026/7'));
    expect(response.statusCode).toBe(201);
    const { invoice, found, notice } = response.json();
    expect(found).toEqual({ qr: true, lines: 0 });
    expect(notice).toMatch(/key/i);
    expect(invoice.extraction).toMatchObject({ ok: false });
    expect(invoice.docNumber).toBe('FT 2026/7');
    expect(invoice.issues.map((i: { code: string }) => i.code)).toContain('no_lines');
  });

  it('tells the person when the AI answer is unusable, after one retry', async () => {
    const shop = await newShop(ctx);
    ai.reply = { status: 200, content: 'I am sorry, I cannot read images' };
    ai.requests.length = 0;
    const response = await scan(shop, await photoFor('FT 2026/8'));
    expect(response.statusCode).toBe(201);
    expect(response.json().notice).toContain('type the lines in');
    expect(ai.requests).toHaveLength(2);
  });

  it('reports lines the AI produced that could not be used', async () => {
    const shop = await newShop(ctx);
    ai.reply = { status: 200, content: aiAnswer({ lines: [{ description: 'Good', quantity: 1, unitPrice: 1, vatRate: 23 }, { description: 'Bad', quantity: 0 }] }) };
    const response = await scan(shop, await photoFor('FT 2026/9'));
    expect(response.json().notice).toContain('1 line could not be read');
  });

  it('does not keep a second copy when the AI reveals an invoice that is already in', async () => {
    const shop = await newShop(ctx);
    ai.reply = { status: 200, content: aiAnswer({ document: { type: 'FT', number: 'FT 77/1', date: '2026-03-01' } }) };
    // A photo with no readable code: the invoice number only comes from the AI.
    const noCode = await makePhoto('https://example.com/not-an-invoice', {});
    const first = await scan(shop, noCode);
    expect(first.statusCode).toBe(201);
    expect(first.json().notice).toContain('not a Portuguese invoice code');
    expect(first.json().invoice).toMatchObject({ docNumber: 'FT 77/1', supplierTaxId: '500000000', qr: null, verified: null });

    const other = await makePhoto('https://example.com/other-code', { rotateDegrees: 5 });
    const second = await scan(shop, other);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toMatchObject({ error: 'duplicate_invoice', existingId: first.json().invoice.id });
    expect((await shop.api.get('/api/invoices')).json().total).toBe(1);
  });

  it('reads all pages again on request and replaces the lines', async () => {
    const shop = await newShop(ctx);
    await addProduct(shop, { name: 'Leite UHT meio gordo 1L', ean: EAN_MILK });
    ai.reply = { status: 200, content: aiAnswer({ lines: [{ description: 'Only one', quantity: 1, unitPrice: 1, vatRate: 23 }] }) };
    const draft = (await scan(shop, await photoFor('FT 2026/10'))).json().invoice;
    expect(draft.lines).toHaveLength(1);

    const page2 = await shop.api.post(`/api/invoices/${draft.id}/pages`, await makePhoto('https://example.com/page2', { rotateDegrees: 2 }), JPEG);
    expect(page2.statusCode).toBe(201);
    expect(page2.json().invoice.pages).toHaveLength(2);

    ai.reply = { status: 200, content: aiAnswer() };
    ai.requests.length = 0;
    const again = await shop.api.post(`/api/invoices/${draft.id}/extract`, {});
    expect(again.statusCode).toBe(200);
    expect(again.json().invoice.lines).toHaveLength(2);
    expect(JSON.stringify(ai.requests[0]!.body.messages)).toContain('2 pictures');
  });

  it('serves the stored picture as an inert image, to its own shop only', async () => {
    const shop = await newShop(ctx);
    const other = await newShop(ctx);
    ai.reply = { status: 200, content: aiAnswer() };
    const draft = (await scan(shop, await photoFor('FT 2026/11'))).json().invoice;
    const image = await shop.api.get(`/api/invoices/${draft.id}/pages/1/image`);
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/jpeg');
    expect(image.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(image.headers['x-content-type-options']).toBe('nosniff');
    expect(image.rawPayload.subarray(0, 2).toString('hex')).toBe('ffd8');
    expect((await shop.api.get(`/api/invoices/${draft.id}/pages/2/image`)).statusCode).toBe(404);
    expect((await shop.api.get(`/api/invoices/${draft.id}/pages/0/image`)).statusCode).toBe(404);
    expect((await other.api.get(`/api/invoices/${draft.id}/pages/1/image`)).statusCode).toBe(404);
  });

  it('keeps every shop’s invoices to itself', async () => {
    const a = await newShop(ctx);
    const b = await newShop(ctx);
    ai.reply = { status: 200, content: aiAnswer() };
    const draft = (await scan(a, await photoFor('FT 2026/12'))).json().invoice;
    expect((await b.api.get('/api/invoices')).json()).toMatchObject({ total: 0, items: [] });
    for (const response of [
      await b.api.get(`/api/invoices/${draft.id}`),
      await b.api.patch(`/api/invoices/${draft.id}`, { docNumber: 'X' }),
      await b.api.put(`/api/invoices/${draft.id}/lines`, { lines: [] }),
      await b.api.post(`/api/invoices/${draft.id}/post`, {}),
      await b.api.post(`/api/invoices/${draft.id}/extract`, {}),
      await b.api.post(`/api/invoices/${draft.id}/pages`, await makePhoto('x', {}), JPEG),
      await b.api.delete(`/api/invoices/${draft.id}`),
    ]) {
      expect(response.statusCode).toBe(404);
    }
    // Another shop can scan the same invoice: duplicates are per shop.
    expect((await scan(b, await photoFor('FT 2026/12'))).statusCode).toBe(201);
  });

  it('does not let one shop attach another shop’s product or line to its invoice', async () => {
    const a = await newShop(ctx);
    const b = await newShop(ctx);
    const foreign = await addProduct(b, { name: 'Not yours' });
    ai.reply = { status: 200, content: aiAnswer() };
    const draftA = (await scan(a, await photoFor('FT 2026/13'))).json().invoice;
    const draftB = (await scan(b, await photoFor('FT 2026/13'))).json().invoice;

    const withForeignProduct = await a.api.put(`/api/invoices/${draftA.id}/lines`, linesFrom(draftA, (l, i) => (i === 0 ? { ...l, productId: foreign.id } : l)));
    expect(withForeignProduct.statusCode).toBe(400);
    expect(withForeignProduct.json().fields).toHaveProperty(['lines.0.productId']);

    const withForeignLine = await a.api.put(`/api/invoices/${draftA.id}/lines`, linesFrom(draftA, (l, i) => (i === 0 ? { ...l, id: draftB.lines[0].id } : l)));
    expect(withForeignLine.statusCode).toBe(400);
    expect(withForeignLine.json().fields).toHaveProperty(['lines.0.id']);
  });

  it('refuses archived products and products that were archived after review', async () => {
    const shop = await newShop(ctx);
    const milk = await addProduct(shop, { name: 'Leite UHT meio gordo 1L', ean: EAN_MILK });
    await addProduct(shop, { name: 'Água 1.5L' });
    ai.reply = { status: 200, content: aiAnswer() };
    const draft = (await scan(shop, await photoFor('FT 2026/14'))).json().invoice;
    const reviewed = (await shop.api.put(`/api/invoices/${draft.id}/lines`, linesFrom(draft, (l) => ({ ...l, confirmed: true })))).json();
    expect(reviewed.canPost).toBe(true);

    expect((await shop.api.patch(`/api/products/${milk.id}`, { archived: true })).statusCode).toBe(200);
    const blocked = await shop.api.post(`/api/invoices/${draft.id}/post`, {});
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error).toBe('product_archived');
    expect(await stockOf(ctx, milk.id)).toBe(0);
    const { rows } = await ctx.pool.query("SELECT status FROM invoices WHERE id = $1", [draft.id]);
    expect(rows[0].status).toBe('needs_review');

    const archivedChoice = await shop.api.put(`/api/invoices/${draft.id}/lines`, linesFrom(reviewed, (l, i) => (i === 0 ? { ...l, productId: milk.id } : l)));
    expect(archivedChoice.statusCode).toBe(400);
  });

  it('posts only once when two requests race', async () => {
    const shop = await newShop(ctx);
    const milk = await addProduct(shop, { name: 'Leite UHT meio gordo 1L', ean: EAN_MILK });
    await addProduct(shop, { name: 'Água 1.5L' });
    ai.reply = { status: 200, content: aiAnswer() };
    const draft = (await scan(shop, await photoFor('FT 2026/15'))).json().invoice;
    await shop.api.put(`/api/invoices/${draft.id}/lines`, linesFrom(draft, (l) => ({ ...l, confirmed: true })));

    const results = await Promise.all([1, 2, 3, 4].map(() => shop.api.post(`/api/invoices/${draft.id}/post`, {})));
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 409, 409]);
    expect(await stockOf(ctx, milk.id)).toBe(24);
  });

  it('adds a credit note’s lines as stock going out, and a debit note changes nothing', async () => {
    const shop = await newShop(ctx);
    const milk = await addProduct(shop, { name: 'Leite UHT meio gordo 1L', ean: EAN_MILK });
    await shop.api.post('/api/stock/movements', { productId: milk.id, quantityDelta: 50, reason: 'adjustment' });
    ai.reply = { status: 200, content: aiAnswer({ lines: [{ description: 'Leite UHT', ean: EAN_MILK, quantity: 10, unitPrice: 0.62, vatRate: 6, lineTotal: 6.2, expiryDate: '2026-12-01' }] }) };

    const credit = (await scan(shop, await photoFor('NC 2026/1', { docType: 'NC', reducedBaseCents: 620, normalBaseCents: 0 }))).json().invoice;
    expect(credit).toMatchObject({ docType: 'NC', stockEffect: 'out', verified: true, canPost: true });
    expect((await shop.api.post(`/api/invoices/${credit.id}/post`, {})).statusCode).toBe(200);
    expect(await stockOf(ctx, milk.id)).toBe(40);
    const { rows } = await ctx.pool.query("SELECT quantity_delta::float AS q, expiry_date FROM stock_movements WHERE reason = 'invoice' AND workspace_id = $1", [shop.workspaceId]);
    expect(rows).toEqual([{ q: -10, expiry_date: null }]);

    const debit = (await scan(shop, await photoFor('ND 2026/1', { docType: 'ND', reducedBaseCents: 620, normalBaseCents: 0 }))).json().invoice;
    expect(debit).toMatchObject({ docType: 'ND', stockEffect: 'none' });
    expect((await shop.api.post(`/api/invoices/${debit.id}/post`, {})).statusCode).toBe(200);
    expect(await stockOf(ctx, milk.id)).toBe(40);
  });

  it('lets the person fix the header, and finds duplicates created by typing', async () => {
    const shop = await newShop(ctx);
    ai.reply = { status: 200, content: aiAnswer() };
    const first = (await scan(shop, await photoFor('FT 2026/16'))).json().invoice;
    const manual = (await shop.api.post('/api/invoices/manual', { supplierName: 'Someone' })).json();
    expect(manual).toMatchObject({ status: 'draft', source: 'manual', supplierName: 'Someone' });

    const updated = await shop.api.patch(`/api/invoices/${manual.id}`, { docNumber: ' ft  9/9 ', issueDate: '2026-04-01', supplierTaxId: 'PT 509 445 535' });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ docNumber: 'FT 9/9', issueDate: '2026-04-01', supplierTaxId: '509445535' });

    const clash = await shop.api.patch(`/api/invoices/${manual.id}`, { docNumber: 'ft 2026/16', supplierTaxId: '500000000' });
    expect(clash.statusCode).toBe(409);
    expect(clash.json()).toMatchObject({ error: 'duplicate_invoice', existingId: first.id });

    expect((await shop.api.patch(`/api/invoices/${manual.id}`, { issueDate: '2026-02-30' })).statusCode).toBe(400);
    expect((await shop.api.patch(`/api/invoices/${manual.id}`, {})).statusCode).toBe(400);
  });

  it('fills in a known supplier’s name from the tax number on the code', async () => {
    const shop = await newShop(ctx);
    await shop.api.post('/api/suppliers', { name: 'Grossista Central', taxId: 'PT500000000' });
    ai.reply = { status: 200, content: aiAnswer({ supplier: { name: 'DIST EXEMPLO LDA', taxId: '500000000' } }) };
    const draft = (await scan(shop, await photoFor('FT 2026/17'))).json().invoice;
    expect(draft.supplierName).toBe('Grossista Central');
    expect((await shop.api.put(`/api/invoices/${draft.id}/lines`, linesFrom(draft, (l) => ({ ...l, skipped: true })))).statusCode).toBe(200);
  });

  it('lists invoices, drafts first, with a filter', async () => {
    const shop = await newShop(ctx);
    ai.reply = { status: 200, content: aiAnswer() };
    const first = (await scan(shop, await photoFor('FT 2026/18'))).json().invoice;
    await shop.api.put(`/api/invoices/${first.id}/lines`, linesFrom(first, (l) => ({ ...l, skipped: true })));
    // Skipping every line is not a valid invoice to post.
    expect((await shop.api.post(`/api/invoices/${first.id}/post`, {})).json().error).toBe('not_ready');
    await shop.api.post('/api/invoices/manual', { supplierName: 'B' });

    const all = (await shop.api.get('/api/invoices')).json();
    expect(all.total).toBe(2);
    expect(all.draftCount).toBe(2);
    expect(all.items[0]).toMatchObject({ status: 'draft' });
    expect(all.items.find((i: { id: string }) => i.id === first.id)).toMatchObject({ docNumber: 'FT 2026/18', grossCents: 3348, lineCount: 2, verified: true });
    expect((await shop.api.get('/api/invoices?status=posted')).json().total).toBe(0);
    expect((await shop.api.get('/api/invoices?status=draft&limit=1')).json().items).toHaveLength(1);
    expect((await shop.api.get('/api/invoices?status=nonsense')).statusCode).toBe(400);
  });

  it('asks for acceptance when the lines do not match the code, and records that it was given', async () => {
    const shop = await newShop(ctx);
    const milk = await addProduct(shop, { name: 'Leite UHT meio gordo 1L', ean: EAN_MILK });
    // Only the milk line was read: the water line is missing.
    ai.reply = { status: 200, content: aiAnswer({ lines: [JSON.parse(aiAnswer()).lines[0]] }) };
    const draft = (await scan(shop, await photoFor('FT 2026/19'))).json().invoice;
    expect(draft).toMatchObject({ verified: false, canPost: true, needsMismatchAcceptance: true });
    expect(draft.issues.filter((i: { code: string }) => i.code === 'qr_mismatch').length).toBeGreaterThanOrEqual(2);

    const refused = await shop.api.post(`/api/invoices/${draft.id}/post`, {});
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ error: 'needs_acceptance' });
    expect(refused.json().issues[0].message).toContain('23%');
    expect(await stockOf(ctx, milk.id)).toBe(0);

    const accepted = await shop.api.post(`/api/invoices/${draft.id}/post`, { acceptMismatch: true });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json().verified).toBe(false);
    expect(await stockOf(ctx, milk.id)).toBe(24);
    const { rows } = await ctx.pool.query("SELECT details FROM audit_log WHERE entity_id = $1 AND action = 'invoice.posted'", [draft.id]);
    expect(rows[0].details).toMatchObject({ verified: false, acceptedMismatch: true, lines: 1 });
  });

  it('rejects a line that would add less than a thousandth of a unit', async () => {
    const shop = await newShop(ctx);
    const milk = await addProduct(shop, { name: 'Leite', ean: EAN_MILK });
    const draft = (await shop.api.post('/api/invoices/manual', { supplierName: 'S', docNumber: 'M1', issueDate: '2026-03-01' })).json();
    const saved = await shop.api.put(`/api/invoices/${draft.id}/lines`, {
      lines: [{ description: 'Leite', quantity: 0.001, packSize: 0.001, productId: milk.id }],
    });
    expect(saved.statusCode).toBe(200);
    const posted = await shop.api.post(`/api/invoices/${draft.id}/post`, {});
    expect(posted.statusCode).toBe(409);
    expect(posted.json().error).toBe('line_too_small');
  });
});

// ---- Live QR, manual entry, pictures: no AI needed ----

describeDb('invoice capture without an AI provider', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await createTestContext({ MAX_UPLOAD_MB: '1' });
  });
  afterAll(async () => ctx?.close());

  it('says no AI is set up, keeps the draft, and works with typed lines', async () => {
    const shop = await newShop(ctx);
    const milk = await addProduct(shop, { name: 'Leite UHT meio gordo 1L', ean: EAN_MILK });
    const water = await addProduct(shop, { name: 'Água 1.5L' });
    const response = await shop.api.post('/api/invoices/scan', await photoFor('FT 2026/1'), JPEG);
    expect(response.statusCode).toBe(201);
    expect(response.json().notice).toContain('No AI is set up');
    const draft = response.json().invoice;
    expect(draft).toMatchObject({ docNumber: 'FT 2026/1', lineCount: 0, extraction: null });

    const typed = await shop.api.put(`/api/invoices/${draft.id}/lines`, {
      lines: [
        { description: 'Leite UHT', quantity: 24, unitPrice: 0.62, vatRate: 6, ean: EAN_MILK },
        { description: 'Água', quantity: 6, unitPrice: 2.4, vatRate: 23, productId: water.id },
      ],
    });
    expect(typed.statusCode).toBe(200);
    expect(typed.json()).toMatchObject({ verified: true, canPost: false });
    // Typed lines get a supplier name only from the person.
    expect(typed.json().issues.map((i: { code: string }) => i.code)).toContain('missing_supplier');
    expect(typed.json().lines[0]).toMatchObject({ productId: milk.id, matchMethod: 'ean' });
    expect(typed.json().lines[1]).toMatchObject({ productId: water.id, matchMethod: 'manual' });

    expect((await shop.api.patch(`/api/invoices/${draft.id}`, { supplierName: 'Fornecedor' })).json().canPost).toBe(true);
    expect((await shop.api.post(`/api/invoices/${draft.id}/post`, {})).statusCode).toBe(200);
    expect(await stockOf(ctx, milk.id)).toBe(24);
  });

  it('cannot read lines from a picture without an AI', async () => {
    const shop = await newShop(ctx);
    const manual = (await shop.api.post('/api/invoices/manual', {})).json();
    const noPicture = await shop.api.post(`/api/invoices/${manual.id}/extract`, {});
    expect(noPicture.statusCode).toBe(409);
    expect(noPicture.json().error).toBe('no_pictures');
    await shop.api.post(`/api/invoices/${manual.id}/pages`, await makePhoto('https://example.com', {}), JPEG);
    const noAi = await shop.api.post(`/api/invoices/${manual.id}/extract`, {});
    expect(noAi.statusCode).toBe(409);
    expect(noAi.json().error).toBe('ai_not_configured');
  });

  it('starts a draft from the text of a code scanned live', async () => {
    const shop = await newShop(ctx);
    const text = qrFor('FT 2026/20');
    const response = await shop.api.post('/api/invoices/qr', { text });
    expect(response.statusCode).toBe(201);
    expect(response.json().invoice).toMatchObject({ source: 'qr', docNumber: 'FT 2026/20', supplierTaxId: '500000000', pages: [], lineCount: 0 });
    expect(response.json().invoice.qr.grossTotalCents).toBe(3348);

    const again = await shop.api.post('/api/invoices/qr', { text });
    expect(again.statusCode).toBe(409);
    expect(again.json().error).toBe('duplicate_invoice');

    for (const bad of ['https://example.com', 'A:123*B:456', '   ']) {
      const refused = await shop.api.post('/api/invoices/qr', { text: bad });
      expect(refused.statusCode).toBe(400);
    }
    expect((await shop.api.post('/api/invoices/qr', { text: 'https://example.com' })).json().error).toBe('not_invoice_code');
    expect((await shop.api.post('/api/invoices/qr', {})).statusCode).toBe(400);
  });

  it('takes a better photo for a draft that started from a live scan and adopts its code', async () => {
    const shop = await newShop(ctx);
    const manual = (await shop.api.post('/api/invoices/manual', { supplierName: 'X' })).json();
    const added = await shop.api.post(`/api/invoices/${manual.id}/pages`, await photoFor('FT 2026/21'), JPEG);
    expect(added.statusCode).toBe(201);
    expect(added.json().invoice).toMatchObject({ docNumber: 'FT 2026/21', supplierName: 'X' });
    expect(added.json().invoice.qr).not.toBeNull();
    // A second page with a different code is allowed but flagged.
    const other = await shop.api.post(`/api/invoices/${manual.id}/pages`, await photoFor('FT 2026/22'), JPEG);
    expect(other.json().notice).toContain('different invoice code');
  });

  it('limits an invoice to six pages', { timeout: 60_000 }, async () => {
    const shop = await newShop(ctx);
    const manual = (await shop.api.post('/api/invoices/manual', {})).json();
    for (let i = 0; i < 6; i += 1) {
      const response = await shop.api.post(`/api/invoices/${manual.id}/pages`, await makePhoto(`https://example.com/${i}`, { rotateDegrees: i + 1 }), JPEG);
      expect(response.statusCode).toBe(201);
    }
    const seventh = await shop.api.post(`/api/invoices/${manual.id}/pages`, await makePhoto('https://example.com/7', { rotateDegrees: 9 }), JPEG);
    expect(seventh.statusCode).toBe(409);
    expect(seventh.json().error).toBe('too_many_pages');
  });

  it('refuses things that are not pictures, empty uploads, wrong types and oversized files', async () => {
    const shop = await newShop(ctx);
    const text = await shop.api.post('/api/invoices/scan', Buffer.from('hello, I am not a picture'), JPEG);
    expect(text.statusCode).toBe(400);
    expect(text.json().error).toBe('unsupported_image');
    expect(text.json().message).toContain('JPEG or PNG');

    const empty = await shop.api.post('/api/invoices/scan', Buffer.alloc(0), JPEG);
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error).toBe('no_file');

    // A file that arrives as text or JSON is not a picture, and the message says so.
    const json = await shop.api.post('/api/invoices/scan', { hello: 'world' });
    expect(json.statusCode).toBe(400);
    expect(json.json().error).toBe('unsupported_image');
    expect(json.json().message).toContain('not a picture');
    const plain = await shop.api.post('/api/invoices/scan', 'just some text', { 'content-type': 'text/plain' });
    expect(plain.statusCode).toBe(400);
    expect(plain.json().message).toContain('not a picture');

    const heic = await shop.api.post('/api/invoices/scan', Buffer.from('x'), { 'content-type': 'image/heic' });
    expect(heic.statusCode).toBe(415);
    expect(heic.json().message).toContain('JPEG or PNG');

    const big = await shop.api.post('/api/invoices/scan', Buffer.alloc(1024 * 1024 + 10, 1), JPEG);
    expect(big.statusCode).toBe(413);
    expect(big.json().message).toContain('too large');
    expect((await shop.api.get('/api/invoices')).json().total).toBe(0);
  });

  it('keeps the exact bytes private: the stored picture has no camera metadata', async () => {
    const shop = await newShop(ctx);
    const sharp = (await import('sharp')).default;
    const withGps = await sharp(await photoFor('FT 2026/23')).withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '38/1 43/1 0/1' } }).toBuffer();
    const draft = (await shop.api.post('/api/invoices/scan', withGps, JPEG)).json().invoice;
    const image = await shop.api.get(`/api/invoices/${draft.id}/pages/1/image`);
    expect((await sharp(image.rawPayload).metadata()).exif).toBeUndefined();
  });
});

describeDb('invoice capture limits', () => {
  it('limits how often pictures can be sent', { timeout: 60_000 }, async () => {
    const ctx = await createTestContext({ AI_RATE_LIMIT_PER_MINUTE: '3' });
    try {
      const shop = await newShop(ctx);
      const statuses: number[] = [];
      for (let i = 0; i < 5; i += 1) {
        statuses.push((await shop.api.post('/api/invoices/scan', await makePhoto(`https://example.com/${i}`, { rotateDegrees: i + 1 }), JPEG)).statusCode);
      }
      expect(statuses).toEqual([201, 201, 201, 429, 429]);
    } finally {
      await ctx.close();
    }
  });

  it('caps what a demo visitor can create, and cleans it all up with the sandbox', async () => {
    const ctx = await createTestContext({ DEMO_MODE: 'true', DEMO_STARTS_PER_HOUR: '1000' });
    try {
      const start = await client(ctx.app).post('/api/demo/start');
      const api = client(ctx.app, `its_session=${start.cookies.find((c) => c.name === 'its_session')!.value}`);
      const workspaceId = start.json().workspace.id as string;

      const milk = (await api.post('/api/products', { name: 'Demo milk', ean: EAN_MILK })).json();
      const draft = (await api.post('/api/invoices/manual', { supplierName: 'Demo supplier', docNumber: 'D1', issueDate: '2026-03-01' })).json();
      await api.put(`/api/invoices/${draft.id}/lines`, { lines: [{ description: 'Milk', quantity: 3, productId: milk.id }] });
      expect((await api.post(`/api/invoices/${draft.id}/post`, {})).statusCode).toBe(200);

      const pending = (await api.post('/api/invoices/manual', { supplierName: 'Pending' })).json();
      expect((await api.post(`/api/invoices/${pending.id}/pages`, await makePhoto('https://example.com/demo', {}), JPEG)).statusCode).toBe(201);

      let refused: { statusCode: number; json(): { error: string } } | null = null;
      for (let i = 0; i < 20 && !refused; i += 1) {
        const response = await api.post('/api/invoices/manual', {});
        if (response.statusCode !== 201) refused = response;
      }
      expect(refused?.statusCode).toBe(409);
      expect(refused?.json().error).toBe('demo_limit');
      const { rows } = await ctx.pool.query('SELECT count(*)::int AS n FROM invoices WHERE workspace_id = $1', [workspaceId]);
      expect(rows[0].n).toBeLessThanOrEqual(15);

      // Deleting the sandbox removes invoices, lines, pictures and the movements that point at them.
      await ctx.pool.query('DELETE FROM workspaces WHERE id = $1', [workspaceId]);
      for (const table of ['invoices', 'invoice_files', 'stock_movements']) {
        const left = await ctx.pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE workspace_id = $1`, [workspaceId]);
        expect(left.rows[0].n, table).toBe(0);
      }
      const lines = await ctx.pool.query('SELECT count(*)::int AS n FROM invoice_lines WHERE invoice_id = $1', [draft.id]);
      expect(lines.rows[0].n).toBe(0);
    } finally {
      await ctx.close();
    }
  });
});
