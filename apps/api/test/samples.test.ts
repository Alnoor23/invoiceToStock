// The demo's three sample invoices: the pictures, their QR codes, the saved readings, and the whole road through the API.
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { isValidNif, parseAtQr, verifyLinesAgainstQr } from '@invoice-to-stock/shared';
import { createReplayClient, readSampleImage } from '../src/samples/replay.js';
import { SAMPLES, lineNetCents, qrTextFor, savedAnswerFor, taxed } from '../src/samples/data.js';
import { decodeQrFromImage } from '../src/capture/qr-decode.js';
import { parseExtraction } from '../src/capture/extract.js';
import { prepareStoredImage } from '../src/capture/image.js';
import { client, createOwner, createTestContext, signIn, TEST_DB_URL } from './helpers.js';
import { makePhoto } from './fixtures/photo.js';

const describeDb = TEST_DB_URL ? describe : describe.skip;
const JPEG = { 'content-type': 'image/jpeg' };

const verifiable = (lines: ReturnType<typeof parseExtraction>['lines']) =>
  lines.map((l, i) => ({ lineNo: i + 1, quantity: l.quantity, unitPrice: l.unitPrice, lineTotalCents: l.lineTotalCents, vatRate: l.vatRate }));

describe('sample invoices (no database)', () => {
  it.each(SAMPLES.map((s) => [s.id, s] as const))('%s: the picture carries a valid, scannable code that matches the data', async (_id, sample) => {
    const found = await decodeQrFromImage(await readSampleImage(sample));
    expect(found.text).toBe(qrTextFor(sample));
    const parsed = parseAtQr(found.text!);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(isValidNif(parsed.qr.issuerTaxId)).toBe(true);
    expect(parsed.qr.warnings).toEqual([]);
    expect(parsed.qr.docNumber).toBe(sample.docNumber);
    expect(parsed.qr.grossTotalCents).toBe(taxed(sample).grossCents);
  });

  it('every line adds up to what is printed, and the data is plausible', () => {
    for (const sample of SAMPLES) {
      expect(sample.lines.length).toBeGreaterThan(0);
      for (const line of sample.lines) {
        expect(lineNetCents(line)).toBeGreaterThan(0);
        expect(Number.isInteger(line.quantity * 1000)).toBe(true);
      }
    }
  });

  it('the saved readings verify against the QR code, except the one that is meant to be misread', async () => {
    const status: Record<string, string> = {};
    for (const sample of SAMPLES) {
      const parsed = parseAtQr(qrTextFor(sample));
      if (!parsed.ok) throw new Error('bad sample code');
      const read = parseExtraction(savedAnswerFor(sample));
      expect(read.lines).toHaveLength(sample.lines.length);
      expect(read.droppedLines).toBe(0);
      status[sample.id] = verifyLinesAgainstQr(parsed.qr, verifiable(read.lines)).status;
    }
    expect(status).toEqual({ aurora: 'match', atlantico: 'mismatch', vale: 'match' });
  });

  it('fixing the misread price makes the misread sample match', () => {
    const sample = SAMPLES.find((s) => s.id === 'atlantico')!;
    const parsed = parseAtQr(qrTextFor(sample));
    if (!parsed.ok) throw new Error('bad sample code');
    const fixed = parseExtraction(savedAnswerFor({ ...sample, lines: sample.lines.map((l) => ({ ...l, misread: undefined })) }));
    expect(verifyLinesAgainstQr(parsed.qr, verifiable(fixed.lines)).status).toBe('match');
  });

  it('the replay client answers for the samples and only for them', async () => {
    const replay = createReplayClient();
    for (const sample of SAMPLES) {
      const stored = await prepareStoredImage(await readSampleImage(sample));
      expect(await replay.generate({ prompt: 'read', images: [{ mime: 'image/jpeg', data: stored.bytes }] })).toBe(savedAnswerFor(sample));
    }
    const other = await prepareStoredImage(await makePhoto('https://example.com/other', {}));
    await expect(replay.generate({ prompt: 'read', images: [{ mime: 'image/jpeg', data: other.bytes }] })).rejects.toMatchObject({ kind: 'bad_request' });
    await expect(replay.generate({ prompt: 'read' })).rejects.toMatchObject({ kind: 'bad_request' });
  });

  it('the pictures are small enough to ship', async () => {
    for (const sample of SAMPLES) expect((await readFile(`${new URL('../sample-invoices/', import.meta.url).pathname}${sample.id}.jpg`)).length).toBeLessThan(300_000);
  });
});

describeDb('sample invoices in a demo sandbox', () => {
  async function demo(ctx: Awaited<ReturnType<typeof createTestContext>>) {
    const start = await client(ctx.app).post('/api/demo/start');
    return client(ctx.app, `its_session=${start.cookies.find((c) => c.name === 'its_session')!.value}`);
  }

  it('lists the samples and serves their pictures, to demo visitors only', async () => {
    const ctx = await createTestContext({ DEMO_MODE: 'true', DEMO_STARTS_PER_HOUR: '1000' });
    try {
      const api = await demo(ctx);
      const list = await api.get('/api/samples');
      expect(list.statusCode).toBe(200);
      expect(list.json().map((s: { id: string }) => s.id)).toEqual(['aurora', 'atlantico', 'vale']);
      expect(list.json()[0]).toMatchObject({ supplierName: 'Distribuição Aurora, Lda', grossCents: 14138, lines: 5 });

      const full = await api.get('/api/samples/aurora/image');
      expect(full.statusCode).toBe(200);
      expect(full.headers['content-type']).toBe('image/jpeg');
      expect(full.headers['cache-control']).toBe('private, max-age=86400');
      expect(full.headers['content-security-policy']).toContain("default-src 'none'");
      const thumb = await api.get('/api/samples/aurora/image?w=thumb');
      expect(thumb.rawPayload.length).toBeLessThan(full.rawPayload.length);
      expect((await api.get('/api/samples/nope/image')).statusCode).toBe(404);

      expect((await client(ctx.app).get('/api/samples')).statusCode).toBe(401);
    } finally {
      await ctx.close();
    }
  });

  it('a real shop has no samples', async () => {
    const ctx = await createTestContext();
    try {
      await createOwner(ctx, { email: 'shop@example.com', password: 'correct horse battery' });
      const owner = client(ctx.app, await signIn(ctx, 'shop@example.com', 'correct horse battery'));
      expect((await owner.get('/api/samples')).statusCode).toBe(404);
      expect((await owner.get('/api/samples/aurora/image')).statusCode).toBe(404);
    } finally {
      await ctx.close();
    }
  });

  it('scanning each sample behaves as designed, with no AI key', async () => {
    const ctx = await createTestContext({ DEMO_MODE: 'true', DEMO_STARTS_PER_HOUR: '1000' });
    try {
      const api = await demo(ctx);
      const scan = async (id: string) => {
        const response = await api.post('/api/invoices/scan', await readFile(`${new URL('../sample-invoices/', import.meta.url).pathname}${id}.jpg`), JPEG);
        expect(response.statusCode).toBe(201);
        return response.json();
      };

      // 1. clean: every product found by barcode, code matches, ready to post
      const clean = await scan('aurora');
      expect(clean.notice).toBeNull();
      expect(clean.invoice).toMatchObject({ source: 'photo', docNumber: 'FT A2026/2314', verified: true, canPost: true, lineCount: 5 });
      expect(clean.invoice.lines.map((l: { matchMethod: string }) => l.matchMethod)).toEqual(['ean', 'ean', 'ean', 'ean', 'ean']);
      expect(clean.invoice.verification.status).toBe('match');
      const before = (await api.get('/api/stock')).json();
      const posted = await api.post(`/api/invoices/${clean.invoice.id}/post`, {});
      expect(posted.statusCode).toBe(200);
      const after = (await api.get('/api/stock')).json();
      const total = (rows: { stock?: number; quantity?: number }[]) => rows.reduce((sum, r) => sum + Number(r.stock ?? r.quantity ?? 0), 0);
      expect(total(after.items ?? after)).toBe(total(before.items ?? before) + 12 + 12 + 24 + 6 + 12);

      // 2. misread: the code check refuses it until the price is fixed
      const misread = await scan('atlantico');
      expect(misread.invoice.verification.status).toBe('mismatch');
      expect(misread.invoice.needsMismatchAcceptance).toBe(true);
      expect(misread.invoice.lines.map((l: { matchMethod: string | null }) => l.matchMethod)).toEqual(['fuzzy', 'fuzzy', 'fuzzy']);
      const beer = misread.invoice.lines[0];
      expect(beer.unitPrice).toBe(0.62);

      // 3. fresh goods: dates read, one product not in the shop
      const fresh = await scan('vale');
      expect(fresh.invoice.verification.status).toBe('match');
      const byCode = Object.fromEntries(fresh.invoice.lines.map((l: { supplierCode: string }) => [l.supplierCode, l]));
      expect(byCode['FV-OV12']).toMatchObject({ matchMethod: 'ean', expiryDate: '2027-01-08' });
      expect(byCode['FV-MG70']).toMatchObject({ productId: null, expiryDate: '2027-01-05' });
      expect(fresh.invoice.canPost).toBe(false);
    } finally {
      await ctx.close();
    }
  }, 120_000);

  it('a picture of the visitor\'s own is read for its QR code but not for its lines, and says why', async () => {
    const ctx = await createTestContext({ DEMO_MODE: 'true', DEMO_STARTS_PER_HOUR: '1000' });
    try {
      const api = await demo(ctx);
      const response = await api.post('/api/invoices/scan', await makePhoto('https://example.com/own', {}), JPEG);
      expect(response.statusCode).toBe(201);
      const body = response.json();
      expect(body.found.lines).toBe(0);
      expect(body.notice).toContain('three sample invoices');
    } finally {
      await ctx.close();
    }
  }, 60_000);
});
