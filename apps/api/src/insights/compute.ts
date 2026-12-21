import {
  EXPIRY_HORIZON_DAYS,
  EXPIRY_SOON_DAYS,
  REORDER_COVER_DAYS,
  SELLING_WINDOW_DAYS,
  SLOW_COVER_DAYS,
  type ExpiringItem,
  type ReorderItem,
  type SlowItem,
} from '@invoice-to-stock/shared';

const DAY_MS = 24 * 60 * 60 * 1000;

/** One product with what the ledger adds up to for it. */
export interface ProductFacts {
  productId: string;
  name: string;
  unit: string;
  stock: number;
  minStock: number | null;
  /** Taken off the shelf in the last 30 days by sales and stocktake losses. */
  soldLast30: number;
  /** When the product first appeared in the ledger. */
  firstSeenAt: Date | null;
  lastSoldAt: Date | null;
  supplierName: string | null;
}

/** Stock goes in kilos in tenths and everything else by the piece. */
const step = (unit: string): number => (unit === 'kg' || unit === 'l' ? 10 : 1);
const roundUp = (value: number, unit: string): number => Math.ceil(value * step(unit) - 1e-9) / step(unit);
const roundTo = (value: number, unit: string): number => Math.round(value * step(unit) * 10) / (step(unit) * 10);
const clean = (value: number): number => Math.round(value * 1000) / 1000;

export function reorderList(products: ProductFacts[]): ReorderItem[] {
  const items: ReorderItem[] = [];
  for (const p of products) {
    // The same rule as the Stock page's low-stock filter, so the two never disagree.
    if (!(p.stock < 0 || (p.minStock !== null && p.stock <= p.minStock))) continue;
    const dailyRate = p.soldLast30 / SELLING_WINDOW_DAYS;
    const target = Math.max((p.minStock ?? 0) * 2, dailyRate * REORDER_COVER_DAYS);
    items.push({
      productId: p.productId,
      name: p.name,
      unit: p.unit,
      stock: clean(p.stock),
      minStock: p.minStock ?? 0,
      level: p.stock <= 0 ? 'out' : 'low',
      suggested: Math.max(roundUp(target - Math.max(p.stock, 0), p.unit), roundUp(0.1, p.unit)),
      soldLast30: clean(p.soldLast30),
      daysLeft: dailyRate > 0 ? Math.max(0, Math.floor(Math.max(p.stock, 0) / dailyRate)) : null,
      supplierName: p.supplierName,
    });
  }
  const rank = (item: ReorderItem) => (item.level === 'out' ? 0 : 1);
  return items.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (a.daysLeft ?? Number.MAX_SAFE_INTEGER) - (b.daysLeft ?? Number.MAX_SAFE_INTEGER) ||
      a.name.localeCompare(b.name, 'pt'),
  );
}

export interface SlowResult {
  items: SlowItem[];
  /** Whether enough was recorded to judge. */
  available: boolean;
}

/** Enough recorded outflow in the window for "nothing sold" to mean something. */
const MIN_RECORDED_OUTFLOWS = 5;

export function slowMovers(products: ProductFacts[], now: Date, recordedOutflows: number): SlowResult {
  if (recordedOutflows < MIN_RECORDED_OUTFLOWS) return { items: [], available: false };
  const items: SlowItem[] = [];
  for (const p of products) {
    if (p.stock <= 0) continue;
    // A product that arrived a week ago has not had time to prove anything.
    if (!p.firstSeenAt || now.getTime() - p.firstSeenAt.getTime() < SELLING_WINDOW_DAYS * DAY_MS) continue;
    const dailyRate = p.soldLast30 / SELLING_WINDOW_DAYS;
    const daysOfStock = dailyRate > 0 ? p.stock / dailyRate : null;
    if (daysOfStock !== null && daysOfStock <= SLOW_COVER_DAYS) continue;
    items.push({
      productId: p.productId,
      name: p.name,
      unit: p.unit,
      stock: clean(p.stock),
      soldLast30: clean(p.soldLast30),
      daysOfStock: daysOfStock === null ? null : Math.round(daysOfStock),
      lastSoldAt: p.lastSoldAt ? p.lastSoldAt.toISOString() : null,
    });
  }
  // Nothing sold comes first, then the longest supply.
  return { available: true, items: items.sort((a, b) => Number(a.daysOfStock !== null) - Number(b.daysOfStock !== null) || (b.daysOfStock ?? 0) - (a.daysOfStock ?? 0) || b.stock - a.stock || a.name.localeCompare(b.name, 'pt')) };
}

export interface LedgerRow {
  productId: string;
  delta: number;
  at: Date;
  id: number;
  /** ISO date, only on arrivals. */
  expiryDate: string | null;
}

interface Batch {
  expiryDate: string;
  quantity: number;
}

/**
 * Which dated batches are probably still on the shelf, assuming the shop sells the soonest-to-expire stock first.
 *
 * The ledger knows what arrived with which date and how much left, but not which units left, so this walks the history in
 * order: a dated arrival becomes a batch, and everything that leaves comes off the batch that expires first, then off the
 * stock with no date. It is an estimate, and the screen says so.
 */
export function remainingBatches(rows: LedgerRow[]): Map<string, Batch[]> {
  const byProduct = new Map<string, LedgerRow[]>();
  for (const row of rows) {
    const list = byProduct.get(row.productId) ?? [];
    list.push(row);
    byProduct.set(row.productId, list);
  }

  const result = new Map<string, Batch[]>();
  for (const [productId, list] of byProduct) {
    list.sort((a, b) => a.at.getTime() - b.at.getTime() || a.id - b.id);
    const batches: Batch[] = [];
    let undated = 0;
    for (const row of list) {
      if (row.delta > 0) {
        if (row.expiryDate) batches.push({ expiryDate: row.expiryDate, quantity: row.delta });
        else undated += row.delta;
        continue;
      }
      let leaving = -row.delta;
      batches.sort((a, b) => (a.expiryDate < b.expiryDate ? -1 : a.expiryDate > b.expiryDate ? 1 : 0));
      for (const batch of batches) {
        if (leaving <= 0) break;
        const taken = Math.min(batch.quantity, leaving);
        batch.quantity -= taken;
        leaving -= taken;
      }
      undated = Math.max(0, undated - leaving);
    }
    const left = batches.filter((batch) => batch.quantity > 1e-9);
    if (left.length > 0) result.set(productId, left);
  }
  return result;
}

const dayNumber = (isoDate: string): number => Date.parse(`${isoDate}T00:00:00Z`) / DAY_MS;

export function expiringList(
  batches: Map<string, Batch[]>,
  names: Map<string, { name: string; unit: string }>,
  today: string,
): ExpiringItem[] {
  const items: ExpiringItem[] = [];
  for (const [productId, list] of batches) {
    const product = names.get(productId);
    if (!product) continue;
    for (const batch of list) {
      const daysLeft = Math.round(dayNumber(batch.expiryDate) - dayNumber(today));
      if (daysLeft > EXPIRY_HORIZON_DAYS) continue;
      const quantity = roundTo(batch.quantity, product.unit);
      if (quantity <= 0) continue;
      items.push({
        productId,
        name: product.name,
        unit: product.unit,
        expiryDate: batch.expiryDate,
        quantity,
        daysLeft,
        status: daysLeft < 0 ? 'expired' : daysLeft <= EXPIRY_SOON_DAYS ? 'soon' : 'upcoming',
      });
    }
  }
  return items.sort((a, b) => a.daysLeft - b.daysLeft || a.name.localeCompare(b.name, 'pt'));
}

/** What the AI is shown: names, numbers and dates, nothing about people. */
export function summaryFacts(input: { reorder: ReorderItem[]; slow: SlowItem[]; expiring: ExpiringItem[] }) {
  return {
    toReorder: input.reorder.slice(0, 8).map((i) => ({ product: i.name, unit: i.unit, inStock: i.stock, minimum: i.minStock, suggestedOrder: i.suggested, daysLeft: i.daysLeft, usualSupplier: i.supplierName })),
    notSelling: input.slow.slice(0, 6).map((i) => ({ product: i.name, unit: i.unit, inStock: i.stock, soldLast30Days: i.soldLast30 })),
    expiring: input.expiring.slice(0, 8).map((i) => ({ product: i.name, unit: i.unit, quantity: i.quantity, bestBefore: i.expiryDate, daysLeft: i.daysLeft })),
  };
}

const amountText = (value: number, unit: string): string => {
  const text = String(Math.round(value * 100) / 100);
  return unit === 'unit' ? text : `${text} ${unit}`;
};

const inDays = (days: number): string => (days === 0 ? 'today' : days === 1 ? 'tomorrow' : days === -1 ? 'yesterday' : days < 0 ? `${-days} days ago` : `in ${days} days`);

/** A plain summary put together from the lists, for when no AI is involved (the demo). */
export function templateSummary(input: { reorder: ReorderItem[]; slow: SlowItem[]; expiring: ExpiringItem[] }): string {
  const parts: string[] = [];

  if (input.reorder.length > 0) {
    const first = input.reorder.slice(0, 3).map((i) => (i.level === 'out' ? `${i.name} (out of stock)` : i.daysLeft !== null ? `${i.name} (about ${i.daysLeft} ${i.daysLeft === 1 ? 'day' : 'days'} left)` : `${i.name} (${amountText(i.stock, i.unit)} left)`));
    const more = input.reorder.length - first.length;
    parts.push(`Order first: ${first.join(', ')}.${more > 0 ? ` ${more} more ${more === 1 ? 'is' : 'are'} below the minimum.` : ''}`);
  }

  const expired = input.expiring.filter((i) => i.status === 'expired');
  const soon = input.expiring.filter((i) => i.status === 'soon');
  if (expired.length > 0) {
    parts.push(`Take off the shelf: ${expired.slice(0, 3).map((i) => `${amountText(i.quantity, i.unit)} ${i.name} (${inDays(i.daysLeft)})`).join(', ')}.`);
  }
  if (soon.length > 0) {
    parts.push(`Sell first: ${soon.slice(0, 3).map((i) => `${amountText(i.quantity, i.unit)} ${i.name} (best before ${inDays(i.daysLeft)})`).join(', ')}.`);
  }

  if (input.slow.length > 0) {
    const names = input.slow.slice(0, 3).map((i) => `${i.name} (${amountText(i.stock, i.unit)} on the shelf)`);
    parts.push(`Not selling: ${names.join(', ')}. A small discount or a spot near the till can help.`);
  }

  return parts.length > 0 ? parts.join(' ') : 'Nothing needs attention today: stock is above the minimums, nothing is about to expire and everything is selling.';
}
