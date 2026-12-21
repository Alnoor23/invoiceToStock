import {
  invoiceLineInputSchema,
  type CheckableLine,
  type InvoiceLine,
  type InvoiceLineInput,
  type MatchMethod,
} from '@invoice-to-stock/shared';
import { parseDecimal } from '../../format';

/**
 * One invoice line as it is edited: every number is the text the person typed, so "1," or "0.0" can sit in a box
 * while they type. Conversion to numbers (and the checks) happens when the line is saved or checked.
 */
export interface LineForm {
  /** Stays the same for the life of the row on screen, so typing never loses focus when a save finishes. */
  key: string;
  id: string | null;
  description: string;
  supplierCode: string;
  ean: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  vatRate: string;
  /** The line's net amount in euros, as printed. */
  lineTotal: string;
  /**
   * Whether the total moves when quantity or price do. True until someone types a total that differs from
   * quantity times price. It is remembered, not worked out from the boxes each time, because while a price is half
   * typed ("0,") the boxes cannot say whether the total was following.
   */
  totalFollows: boolean;
  packSize: string;
  expiryDate: string;
  productId: string | null;
  productName: string | null;
  matchMethod: MatchMethod | null;
  matchConfidence: number | null;
  skipped: boolean;
  confirmed: boolean;
}

const plain = new Intl.NumberFormat(undefined, { useGrouping: false, maximumFractionDigits: 4 });
const text = (value: number | null): string => (value === null ? '' : plain.format(value));

let counter = 0;
const nextKey = () => `new-${(counter += 1)}`;

export function toForm(line: InvoiceLine): LineForm {
  return {
    key: line.id,
    id: line.id,
    description: line.description,
    supplierCode: line.supplierCode ?? '',
    ean: line.ean ?? '',
    quantity: text(line.quantity),
    unit: line.unit ?? '',
    unitPrice: text(line.unitPrice),
    vatRate: text(line.vatRate),
    lineTotal: line.lineTotalCents === null ? '' : plain.format(line.lineTotalCents / 100),
    totalFollows: totalMatches(line.quantity, line.unitPrice, line.lineTotalCents === null ? null : line.lineTotalCents / 100),
    packSize: text(line.packSize),
    expiryDate: line.expiryDate ?? '',
    productId: line.productId,
    productName: line.productName,
    matchMethod: line.matchMethod,
    matchConfidence: line.matchConfidence,
    skipped: line.skipped,
    confirmed: line.confirmed,
  };
}

export function blankLine(): LineForm {
  return {
    key: nextKey(),
    id: null,
    description: '',
    supplierCode: '',
    ean: '',
    quantity: '1',
    unit: '',
    unitPrice: '',
    vatRate: '',
    lineTotal: '',
    totalFollows: true,
    packSize: '1',
    expiryDate: '',
    productId: null,
    productName: null,
    matchMethod: null,
    matchConfidence: null,
    skipped: false,
    confirmed: false,
  };
}

/** A new line the person started from a product they just chose. */
export const withProduct = (line: LineForm, product: { id: string; name: string } | null): LineForm => ({
  ...line,
  productId: product?.id ?? null,
  productName: product?.name ?? null,
  matchMethod: product ? 'manual' : null,
  matchConfidence: product ? 1 : null,
  confirmed: false,
});

const numberOrNull = (value: string): number | null | undefined => {
  if (value.trim() === '') return null;
  const parsed = parseDecimal(value);
  return parsed === null ? undefined : parsed;
};

/** What quantity times price comes to, in cents, or null while either is missing or not a number. */
const worth = (quantity: string, unitPrice: string): number | null => {
  const q = numberOrNull(quantity);
  const p = numberOrNull(unitPrice);
  return q == null || p == null ? null : Math.round(q * p * 100);
};

/** Whether a total is empty or equals quantity times price (to the cent), so it is the kind that follows them. */
function totalMatches(quantity: number | null, unitPrice: number | null, total: number | null): boolean {
  if (total === null) return true;
  if (quantity === null || unitPrice === null) return false;
  return Math.abs(Math.round(total * 100) - Math.round(quantity * unitPrice * 100)) <= 1;
}

/**
 * The line total follows quantity and price, so fixing a misread price also fixes the total. It only follows while
 * the total is empty or still equals quantity times price: a total someone typed to differ is theirs and stays.
 * Typing a total that agrees with quantity times price (or clearing it) makes it follow again.
 */
export function withTotal(line: LineForm, patch: Partial<LineForm>): Partial<LineForm> {
  if ('lineTotal' in patch) {
    const next = { ...line, ...patch };
    const quantity = numberOrNull(next.quantity);
    const price = numberOrNull(next.unitPrice);
    const total = numberOrNull(next.lineTotal);
    if (total === undefined) return { ...patch, totalFollows: false };
    return { ...patch, totalFollows: totalMatches(quantity ?? null, price ?? null, total) };
  }
  if (!('quantity' in patch) && !('unitPrice' in patch)) return patch;
  if (!line.totalFollows) return patch;
  const after = worth(patch.quantity ?? line.quantity, patch.unitPrice ?? line.unitPrice);
  return after === null ? patch : { ...patch, lineTotal: plain.format(after / 100) };
}

const NOT_A_NUMBER = 'Enter a number, for example 12.5';

export type LineErrors = Partial<Record<'description' | 'quantity' | 'unitPrice' | 'vatRate' | 'lineTotal' | 'packSize' | 'expiryDate' | 'ean', string>>;

/** The line as the server wants it, or what is wrong with each field. */
export function toInput(line: LineForm): { ok: true; value: InvoiceLineInput } | { ok: false; errors: LineErrors } {
  const errors: LineErrors = {};
  const quantity = numberOrNull(line.quantity);
  const unitPrice = numberOrNull(line.unitPrice);
  const vatRate = numberOrNull(line.vatRate);
  const total = numberOrNull(line.lineTotal);
  const packSize = numberOrNull(line.packSize);
  if (quantity === undefined) errors.quantity = NOT_A_NUMBER;
  if (unitPrice === undefined) errors.unitPrice = NOT_A_NUMBER;
  if (vatRate === undefined) errors.vatRate = NOT_A_NUMBER;
  if (total === undefined) errors.lineTotal = NOT_A_NUMBER;
  if (packSize === undefined) errors.packSize = NOT_A_NUMBER;

  const candidate = {
    ...(line.id ? { id: line.id } : {}),
    description: line.description,
    supplierCode: line.supplierCode,
    ean: line.ean,
    quantity: quantity ?? undefined,
    unit: line.unit,
    unitPrice: unitPrice ?? null,
    vatRate: vatRate ?? null,
    lineTotalCents: total === null || total === undefined ? null : Math.round(total * 100),
    packSize: packSize ?? 1,
    expiryDate: line.expiryDate === '' ? null : line.expiryDate,
    productId: line.productId,
    skipped: line.skipped,
    confirmed: line.confirmed,
  };
  const result = invoiceLineInputSchema.safeParse(candidate);
  if (!result.success) {
    for (const issue of result.error.issues) {
      const field = String(issue.path[0]);
      const key = field === 'lineTotalCents' ? 'lineTotal' : field;
      if (key in { description: 1, quantity: 1, unitPrice: 1, vatRate: 1, lineTotal: 1, packSize: 1, expiryDate: 1, ean: 1 }) {
        (errors as Record<string, string>)[key] ??= issue.message;
      }
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  if (!result.success) return { ok: false, errors: { description: 'Check this line' } };
  return { ok: true, value: result.data as unknown as InvoiceLineInput };
}

/** Errors for every line that cannot be saved yet, by position. */
export function lineErrors(lines: LineForm[]): (LineErrors | null)[] {
  return lines.map((line) => {
    const result = toInput(line);
    return result.ok ? null : result.errors;
  });
}

/** The line for the checks that run while typing: lenient, so half-typed numbers count as missing, not as crashes. */
export function toCheckable(line: LineForm, lineNo: number): CheckableLine {
  const price = numberOrNull(line.unitPrice);
  const total = numberOrNull(line.lineTotal);
  const rate = numberOrNull(line.vatRate);
  return {
    lineNo,
    description: line.description,
    quantity: numberOrNull(line.quantity) ?? 0,
    unitPrice: price ?? null,
    lineTotalCents: total === null || total === undefined ? null : Math.round(total * 100),
    vatRate: rate ?? null,
    productId: line.productId,
    matchMethod: line.matchMethod,
    confirmed: line.confirmed,
    skipped: line.skipped,
    expiryDate: /^\d{4}-\d{2}-\d{2}$/.test(line.expiryDate) ? line.expiryDate : null,
  };
}

/**
 * After the server saved the lines, take over only what the server decides (ids, the product it matched, a learned pack
 * size) and keep everything the person typed exactly as typed, so the cursor never jumps.
 */
export function mergeSaved(local: LineForm[], saved: InvoiceLine[]): LineForm[] {
  if (local.length !== saved.length) return saved.map(toForm);
  return local.map((line, i) => {
    const server = saved[i]!;
    const learnedPack = parseDecimal(line.packSize) !== server.packSize;
    return {
      ...line,
      id: server.id,
      productId: server.productId,
      productName: server.productName,
      matchMethod: server.matchMethod,
      matchConfidence: server.matchConfidence,
      confirmed: server.confirmed,
      ...(learnedPack ? { packSize: text(server.packSize) } : {}),
    };
  });
}

/** Whether two sets of lines say the same thing (ignoring how they are keyed on screen). */
export function sameLines(a: LineForm[], b: LineForm[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((line, i) => JSON.stringify({ ...line, key: '' }) === JSON.stringify({ ...b[i]!, key: '' }));
}
