/**
 * The fiscal QR code printed on every Portuguese invoice (Autoridade Tributária, Portaria 195/2020).
 *
 * The code holds the invoice's header and totals, NOT its lines: who issued it, the document number, the date,
 * and the tax base and VAT for each rate. That is enough to prove an invoice is the one it claims to be and to check
 * that lines read from a photo add up, which is how the app uses it.
 *
 * Format: `CODE:value` pairs joined by `*`, for example
 *   A:500000000*B:999999990*C:PT*D:FT*E:N*F:20260105*G:FT 2026/17*H:ABCD1234-17*I1:PT*I7:100.00*I8:23.00*N:23.00*O:123.00*Q:kLp9*R:1234
 */

/** The document types the AT defines, with plain names. Unknown codes are kept as they are. */
export const AT_DOC_TYPES: Record<string, string> = {
  FT: 'Invoice',
  FR: 'Invoice-receipt',
  FS: 'Simplified invoice',
  ND: 'Debit note',
  NC: 'Credit note',
  VD: 'Sales receipt',
  GT: 'Transport guide',
  GR: 'Delivery note',
  GD: 'Return note',
  GA: 'Transport guide (own goods)',
};

/** The codes to offer in a list, most common first. */
export const DOC_TYPE_CODES = ['FT', 'FR', 'FS', 'NC', 'ND', 'GR', 'GT', 'VD'] as const;

export type StockEffect = 'in' | 'out' | 'none';

/**
 * What posting a document does to stock. Invoices and delivery notes bring goods in, credit notes and return notes
 * send them back, and a debit note only adds charges to goods that were already counted.
 */
export function stockEffectOf(docType: string | null | undefined): StockEffect {
  switch (docType) {
    case 'NC':
    case 'GD':
      return 'out';
    case 'ND':
      return 'none';
    default:
      return 'in';
  }
}

export type VatBand = 'reduced' | 'intermediate' | 'normal';
export type FiscalSpace = 'PT' | 'PT-AC' | 'PT-MA';

/** VAT rates in force, by fiscal space: mainland Portugal, the Azores and Madeira. */
export const VAT_RATES: Record<FiscalSpace, Record<VatBand, number>> = {
  PT: { reduced: 6, intermediate: 13, normal: 23 },
  'PT-AC': { reduced: 4, intermediate: 9, normal: 16 },
  'PT-MA': { reduced: 5, intermediate: 12, normal: 22 },
};

export interface QrBand {
  baseCents: number;
  vatCents: number;
}

export interface QrRegion {
  space: FiscalSpace;
  /** Base for goods exempt from VAT. */
  exemptBaseCents: number;
  reduced: QrBand;
  intermediate: QrBand;
  normal: QrBand;
}

export interface AtQr {
  issuerTaxId: string;
  buyerTaxId: string;
  buyerCountry: string;
  docType: string;
  /** N normal, S self-billing, A cancelled, R summary, F invoiced. */
  docStatus: string;
  /** YYYY-MM-DD */
  date: string;
  docNumber: string;
  /** The unique document code. "0" on documents from before it was required. */
  atcud: string;
  regions: QrRegion[];
  /** Value not subject to VAT. */
  nonTaxableCents: number;
  stampDutyCents: number;
  totalTaxCents: number | null;
  /** The document total with tax. Null on documents that carry no amounts, such as some transport guides. */
  grossTotalCents: number | null;
  withholdingCents: number;
  hashChars: string;
  certificateNumber: string;
  freeText: string | null;
  /** Things that look wrong but do not stop the code being used. */
  warnings: AtQrWarning[];
}

export interface AtQrWarning {
  code: 'issuer_nif_invalid' | 'totals_inconsistent' | 'date_in_future';
  message: string;
}

export type AtQrResult =
  | { ok: true; qr: AtQr }
  | { ok: false; reason: 'not_at_qr' | 'incomplete'; message: string };

/** The Portuguese tax number (NIF) check digit. Consumer "999999990" passes. */
export function isValidNif(nif: string): boolean {
  if (!/^\d{9}$/.test(nif)) return false;
  let sum = 0;
  for (let i = 0; i < 8; i += 1) sum += Number(nif[i]) * (9 - i);
  const check = 11 - (sum % 11);
  return (check >= 10 ? 0 : check) === Number(nif[8]);
}

/** The ninth digit that makes the first eight a valid NIF. For building sample data. */
export function nifCheckDigit(firstEight: string): number {
  if (!/^\d{8}$/.test(firstEight)) throw new Error('Expected 8 digits');
  let sum = 0;
  for (let i = 0; i < 8; i += 1) sum += Number(firstEight[i]) * (9 - i);
  const check = 11 - (sum % 11);
  return check >= 10 ? 0 : check;
}

/** "123.45" → 12345 exactly, without floating point. Null when the text is not an amount. */
export function amountToCents(text: string): number | null {
  const match = /^(-?)(\d{1,12})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!match) return null;
  const cents = Number(match[2]) * 100 + Number((match[3] ?? '').padEnd(2, '0'));
  return match[1] ? -cents : cents;
}

export function centsToAmount(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function isoDate(compact: string): string | null {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(compact);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return `${match[1]}-${match[2]}-${match[3]}`;
}

/** Whether a scanned text is plausibly a Portuguese invoice code, so other QR codes get a clear message. */
export function looksLikeAtQr(text: string): boolean {
  return /^\s*A:\d{9}\*B:/.test(text);
}

const REGION_PREFIXES: { prefix: 'I' | 'J' | 'K'; space: FiscalSpace }[] = [
  { prefix: 'I', space: 'PT' },
  { prefix: 'J', space: 'PT-AC' },
  { prefix: 'K', space: 'PT-MA' },
];

const NOT_AT = 'This QR code is not a Portuguese invoice code.';

export function parseAtQr(text: string, today: Date = new Date()): AtQrResult {
  if (!looksLikeAtQr(text)) return { ok: false, reason: 'not_at_qr', message: NOT_AT };

  const fields = new Map<string, string>();
  for (const part of text.trim().split('*')) {
    const colon = part.indexOf(':');
    if (colon <= 0) return { ok: false, reason: 'not_at_qr', message: NOT_AT };
    const code = part.slice(0, colon);
    if (!/^[A-Z][0-9]?$/.test(code) || fields.has(code)) return { ok: false, reason: 'not_at_qr', message: NOT_AT };
    fields.set(code, part.slice(colon + 1));
  }

  const missing = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].filter((code) => !fields.get(code));
  if (missing.length > 0) {
    return { ok: false, reason: 'incomplete', message: `The invoice code is missing ${missing.join(', ')}. Try scanning again.` };
  }
  const get = (code: string) => fields.get(code) ?? '';

  const date = isoDate(get('F'));
  if (!date) return { ok: false, reason: 'incomplete', message: 'The date in the invoice code is not valid.' };

  const warnings: AtQrWarning[] = [];

  const amount = (code: string): number | null => {
    const raw = fields.get(code);
    return raw === undefined ? null : amountToCents(raw);
  };
  // Any amount that is present but unreadable makes the whole code unusable: guessing would give wrong checks.
  for (const [code, raw] of fields) {
    if (/^[IJK][2-8]$/.test(code) || ['L', 'M', 'N', 'O', 'P'].includes(code)) {
      if (amountToCents(raw) === null) {
        return { ok: false, reason: 'incomplete', message: `The amount ${code} in the invoice code could not be read.` };
      }
    }
  }

  const regions: QrRegion[] = [];
  for (const { prefix, space } of REGION_PREFIXES) {
    const present = [1, 2, 3, 4, 5, 6, 7, 8].some((n) => fields.has(`${prefix}${n}`));
    if (!present) continue;
    const band = (base: number, vat: number): QrBand => ({ baseCents: amount(`${prefix}${base}`) ?? 0, vatCents: amount(`${prefix}${vat}`) ?? 0 });
    regions.push({
      space,
      exemptBaseCents: amount(`${prefix}2`) ?? 0,
      reduced: band(3, 4),
      intermediate: band(5, 6),
      normal: band(7, 8),
    });
  }

  const issuerTaxId = get('A');
  if (!isValidNif(issuerTaxId)) {
    warnings.push({ code: 'issuer_nif_invalid', message: 'The issuer’s tax number fails its check digit. The code may be misread.' });
  }

  const qr: AtQr = {
    issuerTaxId,
    buyerTaxId: get('B'),
    buyerCountry: get('C'),
    docType: get('D'),
    docStatus: get('E'),
    date,
    docNumber: get('G').replace(/\s+/g, ' ').trim(),
    atcud: get('H'),
    regions,
    nonTaxableCents: amount('L') ?? 0,
    stampDutyCents: amount('M') ?? 0,
    totalTaxCents: amount('N'),
    grossTotalCents: amount('O'),
    withholdingCents: amount('P') ?? 0,
    hashChars: get('Q'),
    certificateNumber: get('R'),
    freeText: fields.get('S') ?? null,
    warnings,
  };

  if (qr.grossTotalCents !== null) {
    const bases = regions.reduce(
      (sum, r) => sum + r.exemptBaseCents + r.reduced.baseCents + r.intermediate.baseCents + r.normal.baseCents,
      0,
    );
    const vat = regions.reduce((sum, r) => sum + r.reduced.vatCents + r.intermediate.vatCents + r.normal.vatCents, 0);
    const candidates = [bases + vat + qr.nonTaxableCents, bases + vat + qr.nonTaxableCents + qr.stampDutyCents];
    // Withholding is subtracted from what is paid, not from the document total, but some software does it anyway.
    const near = (expected: number) => Math.abs(Math.abs(expected) - Math.abs(qr.grossTotalCents ?? 0)) <= 2;
    if (!candidates.some(near)) {
      warnings.push({ code: 'totals_inconsistent', message: 'The bases and VAT in the invoice code do not add up to its total.' });
    }
  }

  const tomorrow = new Date(today.getTime() + 24 * 3600 * 1000).toISOString().slice(0, 10);
  if (date > tomorrow) warnings.push({ code: 'date_in_future', message: 'The invoice date is in the future.' });

  return { ok: true, qr };
}

/** The code's text for a set of facts. Used to build sample invoices and test data. */
export interface AtQrInput {
  issuerTaxId: string;
  buyerTaxId?: string;
  buyerCountry?: string;
  docType?: string;
  docStatus?: string;
  /** YYYY-MM-DD */
  date: string;
  docNumber: string;
  atcud?: string;
  space?: FiscalSpace;
  exemptBaseCents?: number;
  reducedBaseCents?: number;
  intermediateBaseCents?: number;
  normalBaseCents?: number;
  nonTaxableCents?: number;
  hashChars?: string;
  certificateNumber?: string;
}

const vatOn = (baseCents: number, rate: number): number => Math.round((baseCents * rate) / 100);

export function buildAtQrText(input: AtQrInput): string {
  const space = input.space ?? 'PT';
  const rates = VAT_RATES[space];
  const prefix = { PT: 'I', 'PT-AC': 'J', 'PT-MA': 'K' }[space];
  const bands: [string, number, number][] = [
    ['3', input.reducedBaseCents ?? 0, rates.reduced],
    ['5', input.intermediateBaseCents ?? 0, rates.intermediate],
    ['7', input.normalBaseCents ?? 0, rates.normal],
  ];
  const exempt = input.exemptBaseCents ?? 0;
  const nonTaxable = input.nonTaxableCents ?? 0;

  const parts: string[] = [
    `A:${input.issuerTaxId}`,
    `B:${input.buyerTaxId ?? '999999990'}`,
    `C:${input.buyerCountry ?? 'PT'}`,
    `D:${input.docType ?? 'FT'}`,
    `E:${input.docStatus ?? 'N'}`,
    `F:${input.date.replace(/-/g, '')}`,
    `G:${input.docNumber}`,
    `H:${input.atcud ?? '0'}`,
    `${prefix}1:${space}`,
  ];
  let totalVat = 0;
  let totalBase = exempt;
  if (exempt > 0) parts.push(`${prefix}2:${centsToAmount(exempt)}`);
  for (const [n, base, rate] of bands) {
    if (base <= 0) continue;
    const vat = vatOn(base, rate);
    totalVat += vat;
    totalBase += base;
    parts.push(`${prefix}${n}:${centsToAmount(base)}`, `${prefix}${Number(n) + 1}:${centsToAmount(vat)}`);
  }
  if (nonTaxable > 0) parts.push(`L:${centsToAmount(nonTaxable)}`);
  parts.push(
    `N:${centsToAmount(totalVat)}`,
    `O:${centsToAmount(totalBase + totalVat + nonTaxable)}`,
    `Q:${input.hashChars ?? 'AbCd'}`,
    `R:${input.certificateNumber ?? '9999'}`,
  );
  return parts.join('*');
}
