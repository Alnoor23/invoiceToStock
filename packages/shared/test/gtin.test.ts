import { describe, expect, it } from 'vitest';
import { gtinCheckDigit, isValidGtin, makeEan13 } from '../src/gtin';

describe('GTIN helpers', () => {
  it('accepts real-world valid codes of every supported length', () => {
    expect(isValidGtin('4006381333931')).toBe(true); // EAN-13
    expect(isValidGtin('5901234123457')).toBe(true); // EAN-13 (GS1 example)
    expect(isValidGtin('036000291452')).toBe(true); // UPC-A
    expect(isValidGtin('96385074')).toBe(true); // EAN-8
    expect(isValidGtin('10012345678902')).toBe(true); // GTIN-14
  });

  it('rejects a wrong check digit, wrong length and non-digits', () => {
    expect(isValidGtin('4006381333932')).toBe(false);
    expect(isValidGtin('400638133393')).toBe(false);
    expect(isValidGtin('40063813339311')).toBe(false);
    expect(isValidGtin('40063813339A1')).toBe(false);
    expect(isValidGtin('')).toBe(false);
  });

  it('computes check digits', () => {
    expect(gtinCheckDigit('400638133393')).toBe(1);
    expect(gtinCheckDigit('000000000000')).toBe(0);
    expect(() => gtinCheckDigit('12a')).toThrow();
  });

  it('builds valid in-store EAN-13 codes for demo data', () => {
    const ean = makeEan13('200000000010');
    expect(ean).toHaveLength(13);
    expect(ean.startsWith('2')).toBe(true);
    expect(isValidGtin(ean)).toBe(true);
    expect(() => makeEan13('123')).toThrow();
  });
});
