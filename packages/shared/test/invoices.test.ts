import { describe, expect, it } from 'vitest';
import {
  ALL_VAT_RATES,
  buildAtQrText,
  checkInvoice,
  invoiceLineInputSchema,
  invoiceLinesReplaceSchema,
  invoiceUpdateSchema,
  normalizeDocNumber,
  normalizeTaxId,
  parseAtQr,
  type CheckableInvoice,
  type CheckableLine,
} from '../src';

const TODAY = new Date('2026-06-01T12:00:00Z');

const qrText = buildAtQrText({
  issuerTaxId: '500000000',
  date: '2026-03-14',
  docNumber: 'FT 2026/1',
  reducedBaseCents: 2000,
  normalBaseCents: 10000,
});
const parsed = parseAtQr(qrText, TODAY);
if (!parsed.ok) throw new Error('fixture');
const qr = parsed.qr;

const line = (n: number, patch: Partial<CheckableLine> = {}): CheckableLine => ({
  lineNo: n,
  description: `Item ${n}`,
  quantity: 1,
  unitPrice: 10,
  lineTotalCents: null,
  vatRate: 23,
  productId: `p${n}`,
  matchMethod: 'ean',
  confirmed: false,
  skipped: false,
  expiryDate: null,
  ...patch,
});

const goodLines = [line(1, { quantity: 10, unitPrice: 6 }), line(2, { quantity: 4, unitPrice: 10 }), line(3, { quantity: 5, unitPrice: 4, vatRate: 6 })];

const invoice = (patch: Partial<CheckableInvoice> = {}): CheckableInvoice => ({
  docType: 'FT',
  docNumber: 'FT 2026/1',
  issueDate: '2026-03-14',
  supplierName: 'Fornecedor Exemplo',
  qr,
  lines: goodLines,
  ...patch,
});

const codes = (i: CheckableInvoice) => checkInvoice(i, TODAY).issues.map((x) => x.code);

describe('normalising what is read from paper', () => {
  it('treats spacing and case differences as the same number', () => {
    expect(normalizeDocNumber('  ft   2026/17 ')).toBe('FT 2026/17');
    expect(normalizeTaxId('PT 500.000.000')).toBe('500000000');
    expect(normalizeTaxId('pt500-000-000')).toBe('500000000');
  });

  it('lists every VAT rate once, sorted', () => {
    expect(ALL_VAT_RATES).toEqual([0, 4, 5, 6, 9, 12, 13, 16, 22, 23]);
  });
});

describe('checking an invoice before posting', () => {
  it('has no problems when everything agrees with the code', () => {
    const result = checkInvoice(invoice(), TODAY);
    expect(result.issues).toEqual([]);
    expect(result.canPost).toBe(true);
    expect(result.needsMismatchAcceptance).toBe(false);
    expect(result.verification?.status).toBe('match');
  });

  it('blocks posting when the header is incomplete', () => {
    const result = checkInvoice(invoice({ supplierName: ' ', docNumber: null, issueDate: null, qr: null }), TODAY);
    expect(result.canPost).toBe(false);
    expect(result.issues.map((i) => i.code)).toEqual(expect.arrayContaining(['missing_supplier', 'missing_doc_number', 'missing_date']));
  });

  it('blocks posting a line that is not linked to a product, unless it is skipped', () => {
    const unmatched = invoice({ lines: [goodLines[0]!, line(2, { productId: null }), goodLines[2]!] });
    const blocked = checkInvoice(unmatched, TODAY);
    expect(blocked.canPost).toBe(false);
    expect(blocked.issues.find((i) => i.code === 'line_unmatched')?.lineNo).toBe(2);
    const skipped = invoice({ lines: [goodLines[0]!, line(2, { productId: null, skipped: true }), goodLines[2]!] });
    expect(codes(skipped)).not.toContain('line_unmatched');
  });

  it('makes a person confirm a suggested product, but not a certain one', () => {
    const suggested = invoice({ lines: [goodLines[0]!, line(2, { matchMethod: 'fuzzy' }), goodLines[2]!] });
    const blocked = checkInvoice(suggested, TODAY);
    expect(blocked.canPost).toBe(false);
    expect(blocked.issues.find((i) => i.code === 'line_suggested')?.lineNo).toBe(2);
    const confirmed = invoice({ lines: [goodLines[0]!, line(2, { matchMethod: 'fuzzy', confirmed: true }), goodLines[2]!] });
    expect(codes(confirmed)).not.toContain('line_suggested');
    const skipped = invoice({ lines: [goodLines[0]!, line(2, { matchMethod: 'llm', skipped: true }), goodLines[2]!] });
    expect(codes(skipped)).not.toContain('line_suggested');
    for (const method of ['ean', 'supplier_code', 'manual'] as const) {
      expect(codes(invoice({ lines: [goodLines[0]!, line(2, { matchMethod: method }), goodLines[2]!] }))).not.toContain('line_suggested');
    }
  });

  it('needs at least one line to add to stock', () => {
    expect(codes(invoice({ lines: [], qr: null }))).toContain('no_lines');
    const allSkipped = invoice({ qr: null, lines: [line(1, { skipped: true }), line(2, { skipped: true })] });
    expect(codes(allSkipped)).toContain('nothing_to_post');
  });

  it('lets a debit note through without linked products, as it changes no stock', () => {
    const debit = invoice({ docType: 'ND', qr: null, lines: [line(1, { productId: null }), line(2, { productId: null, skipped: true })] });
    const result = checkInvoice(debit, TODAY);
    expect(result.canPost).toBe(true);
    expect(result.issues.map((i) => i.code)).not.toContain('nothing_to_post');
  });

  it('rejects lines with no description or no quantity', () => {
    const result = checkInvoice(invoice({ qr: null, lines: [line(1, { description: ' ' }), line(2, { quantity: 0 })] }), TODAY);
    expect(result.issues.filter((i) => i.code === 'line_invalid')).toHaveLength(2);
  });

  it('asks for acceptance when lines do not match the code, and says where', () => {
    const wrong = invoice({ lines: [goodLines[0]!, goodLines[2]!] });
    const result = checkInvoice(wrong, TODAY);
    expect(result.canPost).toBe(true);
    expect(result.needsMismatchAcceptance).toBe(true);
    const messages = result.issues.filter((i) => i.code === 'qr_mismatch').map((i) => i.message);
    expect(messages.some((m) => m.includes('23%'))).toBe(true);
    expect(messages.length).toBeGreaterThanOrEqual(2);
  });

  it('says the lines could not be checked while a price is missing, without blocking', () => {
    const noPrice = invoice({ lines: [goodLines[0]!, line(2, { unitPrice: null })] });
    const result = checkInvoice(noPrice, TODAY);
    expect(result.verification?.status).toBe('unverifiable');
    expect(result.needsMismatchAcceptance).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain('qr_unverified');
  });

  it('notes when no code was scanned', () => {
    const result = checkInvoice(invoice({ qr: null }), TODAY);
    expect(result.verification).toBeNull();
    expect(result.issues.map((i) => i.code)).toContain('no_qr');
    expect(result.canPost).toBe(true);
  });

  it('warns when the typed number or date differ from the code', () => {
    expect(codes(invoice({ docNumber: 'FT 2026/2' }))).toContain('doc_differs_from_qr');
    expect(codes(invoice({ issueDate: '2026-03-15' }))).toContain('doc_differs_from_qr');
    expect(codes(invoice({ docNumber: 'ft  2026/1' }))).not.toContain('doc_differs_from_qr');
  });

  it('warns about future dates, unusual VAT rates and expiry before the invoice', () => {
    expect(codes(invoice({ qr: null, issueDate: '2026-12-01' }))).toContain('date_future');
    expect(codes(invoice({ qr: null, lines: [line(1, { vatRate: 21 })] }))).toContain('vat_rate_unknown');
    expect(codes(invoice({ qr: null, lines: [line(1, { expiryDate: '2026-01-01' })] }))).toContain('expiry_before_invoice');
  });

  it('mentions a possible discount when the line total differs from quantity times price', () => {
    const result = checkInvoice(invoice({ qr: null, lines: [line(1, { quantity: 6, unitPrice: 2, lineTotalCents: 1000 })] }), TODAY);
    const issue = result.issues.find((i) => i.code === 'line_math');
    expect(issue?.severity).toBe('info');
    expect(issue?.message).toContain('discount');
    expect(codes(invoice({ qr: null, lines: [line(1, { quantity: 6, unitPrice: 2, lineTotalCents: 1201 })] }))).not.toContain('line_math');
  });

  it('passes on the code’s own warnings', () => {
    const odd = parseAtQr(qrText.replace('A:500000000', 'A:500000001'), TODAY);
    if (!odd.ok) throw new Error('fixture');
    expect(codes(invoice({ qr: odd.qr }))).toContain('qr_warning');
  });
});

describe('invoice line input', () => {
  const valid = { description: '  Leite UHT 1L ', quantity: 12 };

  it('trims text and fills in defaults', () => {
    const parsedLine = invoiceLineInputSchema.parse(valid);
    expect(parsedLine).toMatchObject({
      description: 'Leite UHT 1L',
      supplierCode: null,
      ean: null,
      unitPrice: null,
      vatRate: null,
      packSize: 1,
      expiryDate: null,
      productId: null,
      skipped: false,
      confirmed: false,
    });
  });

  it('turns empty optional text into null', () => {
    expect(invoiceLineInputSchema.parse({ ...valid, supplierCode: '  ', ean: '', unit: '' })).toMatchObject({ supplierCode: null, ean: null, unit: null });
  });

  it.each([
    [{ ...valid, description: ' ' }, 'description'],
    [{ ...valid, quantity: 0 }, 'quantity'],
    [{ ...valid, quantity: -2 }, 'quantity'],
    [{ ...valid, quantity: 1.0001 }, 'quantity'],
    [{ ...valid, unitPrice: -1 }, 'unitPrice'],
    [{ ...valid, vatRate: 120 }, 'vatRate'],
    [{ ...valid, ean: '12345' }, 'ean'],
    [{ ...valid, packSize: 0 }, 'packSize'],
    [{ ...valid, expiryDate: '2026-02-30' }, 'expiryDate'],
    [{ ...valid, expiryDate: '30/02/2026' }, 'expiryDate'],
    [{ ...valid, productId: 'abc' }, 'productId'],
    [{ ...valid, lineTotalCents: 12.5 }, 'lineTotalCents'],
  ])('rejects bad input %#', (input, field) => {
    const result = invoiceLineInputSchema.safeParse(input);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues.some((i) => i.path[0] === field)).toBe(true);
  });

  it('accepts a real barcode', () => {
    expect(invoiceLineInputSchema.parse({ ...valid, ean: '5901234123457' }).ean).toBe('5901234123457');
  });

  it('limits the number of lines', () => {
    const many = Array.from({ length: 301 }, () => valid);
    expect(invoiceLinesReplaceSchema.safeParse({ lines: many }).success).toBe(false);
    expect(invoiceLinesReplaceSchema.safeParse({ lines: many.slice(0, 300) }).success).toBe(true);
  });
});

describe('invoice header update', () => {
  it('normalises the number and needs at least one field', () => {
    expect(invoiceUpdateSchema.parse({ docNumber: ' ft  1/2 ' }).docNumber).toBe('FT 1/2');
    expect(invoiceUpdateSchema.parse({ docNumber: '' }).docNumber).toBeNull();
    expect(invoiceUpdateSchema.safeParse({}).success).toBe(false);
    expect(invoiceUpdateSchema.safeParse({ issueDate: '2026-13-01' }).success).toBe(false);
  });
});
