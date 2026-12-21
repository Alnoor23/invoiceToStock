import { VAT_RATES, centsToAmount, type AtQr, type FiscalSpace, type VatBand } from './at-qr';

/**
 * Checks invoice lines against the totals printed in the invoice's fiscal QR code.
 *
 * The code holds the tax base for each VAT rate and the document total, so lines read from a photo can be proven right
 * (or shown to be wrong) without trusting the reader. A match is strong evidence: it is very unlikely that misread
 * lines still add up to the same bases at every rate.
 */

export interface VerifiableLine {
  lineNo: number;
  quantity: number;
  /** Price per unit before VAT, in euros. */
  unitPrice: number | null;
  /** The line's net amount as printed, when the invoice shows one. Preferred over quantity × price. */
  lineTotalCents: number | null;
  /** The VAT rate in percent, e.g. 23. */
  vatRate: number | null;
}

export type QrCheckStatus = 'match' | 'mismatch' | 'unverifiable';

export interface QrCheck {
  code: 'band' | 'total' | 'vat_rate_unknown' | 'unpriced_lines' | 'no_lines' | 'no_amounts';
  ok: boolean;
  message: string;
  expectedCents?: number;
  actualCents?: number;
}

export interface QrVerification {
  status: QrCheckStatus;
  checks: QrCheck[];
}

const eur = (cents: number) => `€${centsToAmount(cents)}`;

/** Net amount of a line in cents, or null when the line has no usable price. */
export function lineNetCents(line: Pick<VerifiableLine, 'quantity' | 'unitPrice' | 'lineTotalCents'>): number | null {
  if (line.lineTotalCents !== null && Number.isFinite(line.lineTotalCents)) return line.lineTotalCents;
  if (line.unitPrice === null || !Number.isFinite(line.unitPrice) || !Number.isFinite(line.quantity)) return null;
  return Math.round(line.quantity * line.unitPrice * 100);
}

const BAND_NAMES: Record<VatBand, string> = { reduced: 'reduced', intermediate: 'intermediate', normal: 'standard' };

interface BandKey {
  key: string;
  space: FiscalSpace;
  /** Null for the exempt (0%) base. */
  band: VatBand | null;
  rate: number;
}

function bandFor(rate: number, spaces: FiscalSpace[]): BandKey | null {
  if (rate === 0) {
    const space = spaces[0] ?? 'PT';
    return { key: `${space}:exempt`, space, band: null, rate: 0 };
  }
  for (const space of spaces) {
    for (const band of ['reduced', 'intermediate', 'normal'] as const) {
      if (VAT_RATES[space][band] === rate) return { key: `${space}:${band}`, space, band, rate };
    }
  }
  return null;
}

export function verifyLinesAgainstQr(qr: AtQr, lines: VerifiableLine[]): QrVerification {
  const checks: QrCheck[] = [];
  const unverifiable = (check: QrCheck): QrVerification => ({ status: 'unverifiable', checks: [check, ...checks] });

  if (qr.regions.length === 0 || qr.grossTotalCents === null) {
    return unverifiable({ code: 'no_amounts', ok: false, message: 'The invoice code has no amounts to check the lines against.' });
  }
  if (lines.length === 0) {
    return unverifiable({ code: 'no_lines', ok: false, message: 'There are no lines to check yet.' });
  }

  const spaces = qr.regions.map((r) => r.space);
  const expected = new Map<string, { band: BandKey; cents: number }>();
  for (const region of qr.regions) {
    const add = (band: VatBand | null, cents: number) => {
      const rate = band === null ? 0 : VAT_RATES[region.space][band];
      const entry = bandFor(rate, [region.space]);
      if (entry && cents !== 0) expected.set(entry.key, { band: entry, cents: Math.abs(cents) });
    };
    add(null, region.exemptBaseCents);
    add('reduced', region.reduced.baseCents);
    add('intermediate', region.intermediate.baseCents);
    add('normal', region.normal.baseCents);
  }

  const actual = new Map<string, { band: BandKey; cents: number }>();
  const unpriced: number[] = [];
  const unknownRates = new Map<number, number[]>();
  for (const line of lines) {
    const net = lineNetCents(line);
    if (net === null) {
      unpriced.push(line.lineNo);
      continue;
    }
    // A line with no VAT rate cannot be placed in a band, so it counts as unreadable.
    if (line.vatRate === null) {
      unpriced.push(line.lineNo);
      continue;
    }
    const band = bandFor(line.vatRate, spaces);
    if (!band) {
      unknownRates.set(line.vatRate, [...(unknownRates.get(line.vatRate) ?? []), line.lineNo]);
      continue;
    }
    const entry = actual.get(band.key) ?? { band, cents: 0 };
    entry.cents += net;
    actual.set(band.key, entry);
  }

  if (unpriced.length > 0) {
    return unverifiable({
      code: 'unpriced_lines',
      ok: false,
      message: `${unpriced.length === 1 ? `Line ${unpriced[0]} has` : `Lines ${unpriced.join(', ')} have`} no price or VAT rate, so the total cannot be checked.`,
    });
  }

  for (const [rate, lineNos] of unknownRates) {
    checks.push({
      code: 'vat_rate_unknown',
      ok: false,
      message: `${rate}% is not a VAT rate in use (line ${lineNos.join(', ')}). Check the rate.`,
    });
  }

  // Credit notes may be keyed with positive or negative lines, so compare sizes only.
  const tolerance = Math.min(5, Math.max(1, lines.length));
  const keys = new Set([...expected.keys(), ...actual.keys()]);
  let linesGross = 0;
  for (const key of keys) {
    const want = expected.get(key);
    const got = actual.get(key);
    const band = (want ?? got)!.band;
    const wantCents = want?.cents ?? 0;
    const gotCents = Math.abs(got?.cents ?? 0);
    const label = band.band === null ? 'VAT-exempt lines' : `Lines at ${band.rate}% VAT (${BAND_NAMES[band.band]})`;
    const ok = Math.abs(wantCents - gotCents) <= tolerance;
    let message: string;
    if (ok) {
      message = `${label} add up to ${eur(gotCents)}, as in the invoice code.`;
    } else if (gotCents < wantCents) {
      message = `${label} add up to ${eur(gotCents)} but the invoice code says ${eur(wantCents)}. A line may be missing or misread.`;
    } else {
      message = `${label} add up to ${eur(gotCents)} but the invoice code says ${eur(wantCents)}. A price may be misread, or a discount left out.`;
    }
    checks.push({ code: 'band', ok, message, expectedCents: wantCents, actualCents: gotCents });
    linesGross += gotCents + Math.round((gotCents * band.rate) / 100);
  }

  const total = Math.abs(qr.grossTotalCents);
  const extras = [0, Math.abs(qr.nonTaxableCents), Math.abs(qr.nonTaxableCents) + Math.abs(qr.stampDutyCents)];
  const totalOk = extras.some((extra) => Math.abs(linesGross + extra - total) <= tolerance);
  checks.push({
    code: 'total',
    ok: totalOk,
    message: totalOk
      ? `The lines with VAT come to ${eur(linesGross)}, matching the invoice total.`
      : `The lines with VAT come to ${eur(linesGross)} but the invoice total is ${eur(total)}.`,
    expectedCents: total,
    actualCents: linesGross,
  });

  return { status: checks.every((c) => c.ok) ? 'match' : 'mismatch', checks };
}
