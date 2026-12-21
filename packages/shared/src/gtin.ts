/**
 * GTIN (barcode) helpers. EAN-13, EAN-8, UPC-A (12 digits) and GTIN-14 all use the same
 * check-digit rule: weights alternate 3, 1, 3, 1 ... starting from the digit next to the check digit.
 */

const GTIN_LENGTHS = [8, 12, 13, 14];

/** Check digit for the data digits of a GTIN (everything except the last digit). */
export function gtinCheckDigit(dataDigits: string): number {
  if (!/^\d+$/.test(dataDigits)) throw new Error('GTIN data must contain only digits');
  let sum = 0;
  for (let i = 0; i < dataDigits.length; i++) {
    const digit = Number(dataDigits[dataDigits.length - 1 - i]);
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

/** True for a well-formed GTIN-8/12/13/14 whose check digit is correct. */
export function isValidGtin(value: string): boolean {
  if (!/^\d+$/.test(value) || !GTIN_LENGTHS.includes(value.length)) return false;
  return gtinCheckDigit(value.slice(0, -1)) === Number(value.slice(-1));
}

/**
 * Build an EAN-13 from a 12-digit body. Used for the fictional demo products, which start with 2:
 * GS1 reserves 20-29 for in-store use, so such a code never belongs to a real product.
 */
export function makeEan13(twelveDigits: string): string {
  if (!/^\d{12}$/.test(twelveDigits)) throw new Error('An EAN-13 body must be exactly 12 digits');
  return twelveDigits + gtinCheckDigit(twelveDigits);
}
