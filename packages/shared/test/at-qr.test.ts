import { describe, expect, it } from 'vitest';
import {
  amountToCents,
  buildAtQrText,
  centsToAmount,
  isValidNif,
  nifCheckDigit,
  parseAtQr,
  stockEffectOf,
  verifyLinesAgainstQr,
  type AtQr,
  type VerifiableLine,
} from '../src';

const SPEC_EXAMPLE =
  'A:509445535*B:999999990*C:PT*D:FS*E:N*F:20190812*G:FS 01P2019/1*H:0*I1:PT*I7:0.89*I8:0.20*N:0.20*O:1.09*Q:kLp9*R:9999';

const TODAY = new Date('2026-06-01T12:00:00Z');

function parsed(text: string): AtQr {
  const result = parseAtQr(text, TODAY);
  if (!result.ok) throw new Error(result.message);
  return result.qr;
}

describe('tax number check digit', () => {
  it('accepts real and fictional numbers and rejects typos', () => {
    expect(isValidNif('509445535')).toBe(true);
    expect(isValidNif('500000000')).toBe(true);
    expect(isValidNif('999999990')).toBe(true);
    expect(isValidNif('509445536')).toBe(false);
    expect(isValidNif('50944553')).toBe(false);
    expect(isValidNif('5094455350')).toBe(false);
    expect(isValidNif('50944553a')).toBe(false);
  });

  it('builds the check digit that makes a number valid', () => {
    for (const first of ['50944553', '50000000', '51234567', '99999999']) {
      expect(isValidNif(first + nifCheckDigit(first))).toBe(true);
    }
    expect(() => nifCheckDigit('123')).toThrow();
  });
});

describe('amounts', () => {
  it('converts to cents without floating point', () => {
    expect(amountToCents('0.20')).toBe(20);
    expect(amountToCents('1.09')).toBe(109);
    expect(amountToCents('1234.5')).toBe(123450);
    expect(amountToCents('7')).toBe(700);
    expect(amountToCents('-12.30')).toBe(-1230);
    expect(amountToCents('0.07')).toBe(7);
    expect(amountToCents('1.005')).toBeNull();
    expect(amountToCents('1,50')).toBeNull();
    expect(amountToCents('')).toBeNull();
    expect(amountToCents('abc')).toBeNull();
  });

  it('formats cents back', () => {
    expect(centsToAmount(109)).toBe('1.09');
    expect(centsToAmount(5)).toBe('0.05');
    expect(centsToAmount(-1230)).toBe('-12.30');
    expect(centsToAmount(0)).toBe('0.00');
  });
});

describe('parsing the fiscal QR code', () => {
  it('reads the example from the specification', () => {
    const qr = parsed(SPEC_EXAMPLE);
    expect(qr.issuerTaxId).toBe('509445535');
    expect(qr.buyerTaxId).toBe('999999990');
    expect(qr.docType).toBe('FS');
    expect(qr.date).toBe('2019-08-12');
    expect(qr.docNumber).toBe('FS 01P2019/1');
    expect(qr.atcud).toBe('0');
    expect(qr.regions).toHaveLength(1);
    expect(qr.regions[0]?.space).toBe('PT');
    expect(qr.regions[0]?.normal).toEqual({ baseCents: 89, vatCents: 20 });
    expect(qr.totalTaxCents).toBe(20);
    expect(qr.grossTotalCents).toBe(109);
    expect(qr.hashChars).toBe('kLp9');
    expect(qr.certificateNumber).toBe('9999');
    expect(qr.warnings).toEqual([]);
  });

  it('reads every rate and the Azores and Madeira', () => {
    const text =
      'A:500000000*B:123456789*C:PT*D:FT*E:N*F:20260105*G:FT 2026/17*H:ABCD1234-17*I1:PT*I2:5.00*I3:10.00*I4:0.60*I5:20.00*I6:2.60*I7:100.00*I8:23.00*J1:PT-AC*J7:10.00*J8:1.60*N:27.80*O:172.80*Q:kLp9*R:1234*S:Free text';
    const qr = parsed(text);
    expect(qr.regions.map((r) => r.space)).toEqual(['PT', 'PT-AC']);
    const [mainland, azores] = qr.regions;
    expect(mainland?.exemptBaseCents).toBe(500);
    expect(mainland?.reduced).toEqual({ baseCents: 1000, vatCents: 60 });
    expect(mainland?.intermediate).toEqual({ baseCents: 2000, vatCents: 260 });
    expect(mainland?.normal).toEqual({ baseCents: 10000, vatCents: 2300 });
    expect(azores?.normal).toEqual({ baseCents: 1000, vatCents: 160 });
    expect(qr.freeText).toBe('Free text');
    expect(qr.warnings).toEqual([]);
  });

  it('tolerates surrounding whitespace, odd spacing in the number, and fields in any order', () => {
    const qr = parsed(`  ${SPEC_EXAMPLE.replace('G:FS 01P2019/1', 'G:FS   01P2019/1 ')}\n`);
    expect(qr.docNumber).toBe('FS 01P2019/1');
    const shuffled = SPEC_EXAMPLE.split('*').reverse().join('*');
    // The first field must still identify the code, so a shuffled code is not accepted blindly.
    expect(parseAtQr(shuffled, TODAY).ok).toBe(false);
  });

  it('rejects codes that are not Portuguese invoices with a clear message', () => {
    for (const text of ['https://example.com', 'hello', '', '000201010212', 'A:123*B:456']) {
      const result = parseAtQr(text, TODAY);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('not_at_qr');
    }
  });

  it('rejects duplicated fields and malformed parts', () => {
    expect(parseAtQr(`${SPEC_EXAMPLE}*O:2.00`, TODAY).ok).toBe(false);
    expect(parseAtQr(`${SPEC_EXAMPLE}*nonsense`, TODAY).ok).toBe(false);
    expect(parseAtQr(`${SPEC_EXAMPLE}*zz:1`, TODAY).ok).toBe(false);
  });

  it('says what is missing when a required field is absent', () => {
    const result = parseAtQr(SPEC_EXAMPLE.replace('*F:20190812', '').replace('*H:0', ''), TODAY);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('incomplete');
      expect(result.message).toContain('F, H');
    }
  });

  it('rejects impossible dates and unreadable amounts', () => {
    expect(parseAtQr(SPEC_EXAMPLE.replace('20190812', '20190230'), TODAY).ok).toBe(false);
    expect(parseAtQr(SPEC_EXAMPLE.replace('20190812', '2019'), TODAY).ok).toBe(false);
    const bad = parseAtQr(SPEC_EXAMPLE.replace('O:1.09', 'O:1,09'), TODAY);
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.message).toContain('O');
  });

  it('warns, without failing, about an issuer number with a wrong check digit', () => {
    const qr = parsed(SPEC_EXAMPLE.replace('A:509445535', 'A:509445536'));
    expect(qr.warnings.map((w) => w.code)).toContain('issuer_nif_invalid');
  });

  it('warns when the bases and VAT do not add up to the total', () => {
    const qr = parsed(SPEC_EXAMPLE.replace('O:1.09', 'O:5.09'));
    expect(qr.warnings.map((w) => w.code)).toContain('totals_inconsistent');
  });

  it('accepts a total that includes non-taxable value or stamp duty', () => {
    const withNonTaxable = SPEC_EXAMPLE.replace('N:0.20', 'L:2.00*N:0.20').replace('O:1.09', 'O:3.09');
    expect(parsed(withNonTaxable).warnings).toEqual([]);
    const withStamp = SPEC_EXAMPLE.replace('N:0.20', 'M:0.50*N:0.20').replace('O:1.09', 'O:1.59');
    expect(parsed(withStamp).warnings).toEqual([]);
  });

  it('warns about a date in the future but allows one day of clock difference', () => {
    expect(parsed(buildAtQrText({ issuerTaxId: '500000000', date: '2026-06-02', docNumber: 'FT 1/1', normalBaseCents: 100 }))
      .warnings).toEqual([]);
    const future = parsed(buildAtQrText({ issuerTaxId: '500000000', date: '2026-09-01', docNumber: 'FT 1/1', normalBaseCents: 100 }));
    expect(future.warnings.map((w) => w.code)).toContain('date_in_future');
  });

  it('keeps unknown document types as they are and knows what each does to stock', () => {
    expect(parsed(SPEC_EXAMPLE.replace('D:FS', 'D:XY')).docType).toBe('XY');
    expect(stockEffectOf('FT')).toBe('in');
    expect(stockEffectOf('FS')).toBe('in');
    expect(stockEffectOf('GR')).toBe('in');
    expect(stockEffectOf('NC')).toBe('out');
    expect(stockEffectOf('GD')).toBe('out');
    expect(stockEffectOf('ND')).toBe('none');
    expect(stockEffectOf(null)).toBe('in');
  });
});

describe('building a code and reading it back', () => {
  it('round-trips and is internally consistent for every fiscal space', () => {
    for (const space of ['PT', 'PT-AC', 'PT-MA'] as const) {
      const text = buildAtQrText({
        issuerTaxId: '500000000',
        date: '2026-03-14',
        docNumber: 'FT A/123',
        space,
        exemptBaseCents: 250,
        reducedBaseCents: 1234,
        intermediateBaseCents: 5678,
        normalBaseCents: 99999,
      });
      const qr = parsed(text);
      expect(qr.regions[0]?.space).toBe(space);
      expect(qr.warnings).toEqual([]);
      expect(qr.regions[0]?.normal.baseCents).toBe(99999);
      expect(qr.regions[0]?.exemptBaseCents).toBe(250);
    }
  });
});

describe('checking lines against the code', () => {
  const qr = parsed(
    buildAtQrText({
      issuerTaxId: '500000000',
      date: '2026-03-14',
      docNumber: 'FT 2026/1',
      reducedBaseCents: 2000,
      normalBaseCents: 10000,
    }),
  );

  const line = (lineNo: number, quantity: number, unitPrice: number, vatRate: number | null, lineTotalCents: number | null = null): VerifiableLine => ({
    lineNo,
    quantity,
    unitPrice,
    vatRate,
    lineTotalCents,
  });

  const good = [line(1, 10, 6, 23), line(2, 4, 10, 23), line(3, 5, 4, 6)];

  it('matches when every band and the total agree', () => {
    const result = verifyLinesAgainstQr(qr, good);
    expect(result.status).toBe('match');
    expect(result.checks.every((c) => c.ok)).toBe(true);
    expect(result.checks.map((c) => c.code)).toEqual(['band', 'band', 'total']);
  });

  it('prefers the printed line total over quantity times price', () => {
    const result = verifyLinesAgainstQr(qr, [line(1, 3, 33.3333, 23, 10000), line(2, 1, 1, 6, 2000)]);
    expect(result.status).toBe('match');
  });

  it('allows a few cents of rounding across many lines but not a euro', () => {
    const rounding = [line(1, 1, 99.99, 23), line(2, 1, 0.02, 23), line(3, 1, 20, 6)];
    expect(verifyLinesAgainstQr(qr, rounding).status).toBe('match');
    const off = [line(1, 1, 99, 23), line(2, 1, 20, 6)];
    expect(verifyLinesAgainstQr(qr, off).status).toBe('mismatch');
  });

  it('names the band and suggests a missing line when the lines add up to less', () => {
    const result = verifyLinesAgainstQr(qr, [line(1, 10, 6, 23), line(2, 5, 4, 6)]);
    expect(result.status).toBe('mismatch');
    const band = result.checks.find((c) => c.code === 'band' && !c.ok);
    expect(band?.message).toContain('23%');
    expect(band?.message).toContain('€60.00');
    expect(band?.message).toContain('€100.00');
    expect(band?.message).toContain('missing');
    expect(result.checks.find((c) => c.code === 'total')?.ok).toBe(false);
  });

  it('flags a line in the wrong VAT band as two mismatches', () => {
    const result = verifyLinesAgainstQr(qr, [line(1, 10, 6, 6), line(2, 4, 10, 23), line(3, 5, 4, 6)]);
    expect(result.status).toBe('mismatch');
    expect(result.checks.filter((c) => c.code === 'band' && !c.ok)).toHaveLength(2);
  });

  it('reports a band the code does not have', () => {
    const result = verifyLinesAgainstQr(qr, [...good, line(4, 1, 1, 13)]);
    expect(result.status).toBe('mismatch');
    expect(result.checks.some((c) => c.code === 'band' && !c.ok && c.expectedCents === 0)).toBe(true);
  });

  it('flags a VAT rate that does not exist', () => {
    const result = verifyLinesAgainstQr(qr, [...good, line(4, 1, 1, 21)]);
    expect(result.status).toBe('mismatch');
    const check = result.checks.find((c) => c.code === 'vat_rate_unknown');
    expect(check?.message).toContain('21%');
  });

  it('cannot verify while a line has no price or rate, and says which', () => {
    const noPrice: VerifiableLine = { lineNo: 2, quantity: 1, unitPrice: null, lineTotalCents: null, vatRate: 23 };
    const first = verifyLinesAgainstQr(qr, [good[0]!, noPrice]);
    expect(first.status).toBe('unverifiable');
    expect(first.checks[0]?.message).toContain('Line 2');
    const noRate = verifyLinesAgainstQr(qr, [line(1, 1, 5, null), line(2, 1, 5, null)]);
    expect(noRate.status).toBe('unverifiable');
    expect(noRate.checks[0]?.message).toContain('Lines 1, 2');
  });

  it('cannot verify without lines or without amounts in the code', () => {
    expect(verifyLinesAgainstQr(qr, []).status).toBe('unverifiable');
    const transport = { ...qr, regions: [], grossTotalCents: null };
    expect(verifyLinesAgainstQr(transport, good).status).toBe('unverifiable');
  });

  it('matches exempt lines at 0%', () => {
    const exempt = parsed(buildAtQrText({ issuerTaxId: '500000000', date: '2026-03-14', docNumber: 'FT 2026/2', exemptBaseCents: 750, normalBaseCents: 1000 }));
    expect(verifyLinesAgainstQr(exempt, [line(1, 3, 2.5, 0), line(2, 1, 10, 23)]).status).toBe('match');
  });

  it('accounts for non-taxable value and stamp duty in the total', () => {
    const withExtra = parsed(buildAtQrText({ issuerTaxId: '500000000', date: '2026-03-14', docNumber: 'FT 2026/3', normalBaseCents: 1000, nonTaxableCents: 300 }));
    expect(verifyLinesAgainstQr(withExtra, [line(1, 1, 10, 23)]).status).toBe('match');
  });

  it('compares sizes for credit notes whatever sign the lines have', () => {
    const credit = parsed(buildAtQrText({ issuerTaxId: '500000000', date: '2026-03-14', docNumber: 'NC 2026/1', docType: 'NC', normalBaseCents: 1000 }));
    expect(verifyLinesAgainstQr(credit, [line(1, 1, 10, 23)]).status).toBe('match');
    expect(verifyLinesAgainstQr(credit, [line(1, -1, 10, 23)]).status).toBe('match');
  });

  it('handles a mixed-region invoice by rate', () => {
    const mixed = parsed(
      'A:500000000*B:999999990*C:PT*D:FT*E:N*F:20260105*G:FT 1/1*H:0*I1:PT*I7:100.00*I8:23.00*J1:PT-AC*J7:10.00*J8:1.60*N:24.60*O:134.60*Q:abcd*R:1',
    );
    expect(verifyLinesAgainstQr(mixed, [line(1, 1, 100, 23), line(2, 1, 10, 16)]).status).toBe('match');
  });
});
