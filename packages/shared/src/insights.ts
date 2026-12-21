/**
 * What the shop should look at today, worked out from the stock history. The thresholds live here so the
 * server, the screen and the tests all use the same numbers.
 */

/** Sales and stocktake losses of this many days back count as "selling". */
export const SELLING_WINDOW_DAYS = 30;
/** More than this many days of stock at the current pace counts as slow. */
export const SLOW_COVER_DAYS = 90;
/** Batches that expire within this many days are listed. */
export const EXPIRY_HORIZON_DAYS = 30;
/** Within this many days an expiring batch is urgent. */
export const EXPIRY_SOON_DAYS = 7;
/** A reorder suggestion covers this many days of the current pace, or twice the minimum, whichever is more. */
export const REORDER_COVER_DAYS = 21;

export interface ReorderItem {
  productId: string;
  name: string;
  unit: string;
  stock: number;
  minStock: number;
  level: 'out' | 'low';
  /** How many to order to get comfortably above the minimum again. */
  suggested: number;
  soldLast30: number;
  /** Days the stock lasts at the pace of the last 30 days. Null when nothing sold. */
  daysLeft: number | null;
  /** The supplier this product last arrived from. */
  supplierName: string | null;
}

export interface SlowItem {
  productId: string;
  name: string;
  unit: string;
  stock: number;
  soldLast30: number;
  /** Days the stock lasts at the pace of the last 30 days. Null when nothing sold. */
  daysOfStock: number | null;
  /** ISO timestamp of the last sale or stocktake loss, or null when there never was one. */
  lastSoldAt: string | null;
}

export type ExpiryStatus = 'expired' | 'soon' | 'upcoming';

export interface ExpiringItem {
  productId: string;
  name: string;
  unit: string;
  /** ISO date (YYYY-MM-DD) printed on the invoice or typed in. */
  expiryDate: string;
  /** How much of this batch is estimated to be left. */
  quantity: number;
  /** Negative when the date has passed. */
  daysLeft: number;
  status: ExpiryStatus;
}

export interface Insights {
  generatedAt: string;
  reorder: ReorderItem[];
  slow: SlowItem[];
  /**
   * Slow movers can only be judged when sales or stocktakes are recorded. False when too little was recorded in the
   * last 30 days, in which case the screen says how to get this list.
   */
  slowAvailable: boolean;
  expiring: ExpiringItem[];
}

export interface InsightSummary {
  text: string;
  /** "ai": written by the shop's AI. "template": put together from the lists, without AI (the demo). */
  source: 'ai' | 'template';
}
