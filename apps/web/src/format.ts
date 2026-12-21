const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
const dateTimeFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const moneyFormat = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' });
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

/** 3348 shows as "€33.48" or "33,48 €" depending on the visitor's language. */
export const formatEuros = (cents: number): string => moneyFormat.format(cents / 100);

/** A calendar date such as 2026-03-14, which has no time zone, as "14 Mar 2026". */
export const formatDate = (isoDate: string): string => dateFormat.format(new Date(`${isoDate}T00:00:00Z`));

/** 1234.5 shows as "1,234.5" or "1.234,5" depending on the visitor's language. */
export const formatQuantity = (value: number): string => numberFormat.format(value);

/** With an explicit sign, so a change reads as "+8" or "−3". */
export function formatChange(value: number): string {
  if (value === 0) return '0';
  return `${value > 0 ? '+' : '−'}${numberFormat.format(Math.abs(value))}`;
}

export const formatDateTime = (iso: string): string => dateTimeFormat.format(new Date(iso));

/** Round away floating point noise: 0.1 + 0.2 is 0.3 here. Quantities have at most 3 decimals. */
export const roundQuantity = (value: number): number => Math.round(value * 1000) / 1000;

/**
 * Read a number the way people type it. Portuguese keyboards use a comma ("1,5"), so both are accepted.
 * Returns null for anything that is not a plain number.
 */
export function parseDecimal(text: string): number | null {
  const trimmed = text.trim();
  if (!/^-?\d+([.,]\d+)?$/.test(trimmed)) return null;
  return Number(trimmed.replace(',', '.'));
}

/** "1 h 41 min", "12 min", "less than a minute". */
export function formatRemaining(milliseconds: number): string {
  const minutes = Math.ceil(milliseconds / 60_000);
  if (minutes <= 0) return 'less than a minute';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

/** "Expired yesterday", "Expires today", "Expires in 4 days". */
export function formatExpiry(daysLeft: number): string {
  if (daysLeft < -1) return `Expired ${-daysLeft} days ago`;
  if (daysLeft === -1) return 'Expired yesterday';
  if (daysLeft === 0) return 'Expires today';
  if (daysLeft === 1) return 'Expires tomorrow';
  return `Expires in ${daysLeft} days`;
}

/** How long ago something happened, counted in whole days: "today", "yesterday", "36 days ago". */
export function formatDaysAgo(iso: string, nowIso: string): string {
  const days = Math.max(0, Math.floor((Date.parse(nowIso) - Date.parse(iso)) / 86_400_000));
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

/** "Lasts about a day", "Lasts about 12 days". */
export function formatLasts(days: number): string {
  if (days < 1) return 'Lasts less than a day';
  return days < 2 ? 'Lasts about a day' : `Lasts about ${plural(days, 'day', 'days')}`;
}

/** "12" for things counted by the piece, "2.5 kg" for the rest. */
export const formatAmount = (value: number, unit: string): string => (unit === 'unit' ? formatQuantity(value) : `${formatQuantity(value)} ${unit}`);
