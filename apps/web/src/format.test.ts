import { describe, expect, it } from 'vitest';
import { formatAmount, formatDate, formatDaysAgo, formatEuros, formatExpiry, formatLasts, formatRemaining, parseDecimal, roundQuantity } from './format';

describe('parseDecimal', () => {
  it('reads a comma or a point as the decimal mark', () => {
    expect(parseDecimal('1,5')).toBe(1.5);
    expect(parseDecimal('1.5')).toBe(1.5);
    expect(parseDecimal(' -3 ')).toBe(-3);
  });

  it.each(['', 'abc', '1,2,3', '1e3', '1 000', '--1'])('rejects %j', (text) => {
    expect(parseDecimal(text)).toBeNull();
  });
});

describe('roundQuantity', () => {
  it('removes floating point noise', () => {
    expect(roundQuantity(0.1 + 0.2)).toBe(0.3);
  });
});

describe('formatRemaining', () => {
  it.each([
    [0, 'less than a minute'],
    [30_000, '1 min'],
    [12 * 60_000, '12 min'],
    [60 * 60_000, '1 h'],
    [101 * 60_000, '1 h 41 min'],
  ])('%i ms reads as %s', (ms, text) => {
    expect(formatRemaining(ms)).toBe(text);
  });
});

describe('euros and dates', () => {
  it('formats cents as money', () => {
    expect(formatEuros(3348)).toMatch(/33[.,]48/);
    expect(formatEuros(3348)).toContain('€');
    expect(formatEuros(0)).toMatch(/0[.,]00/);
    expect(formatEuros(-250)).toMatch(/2[.,]50/);
  });

  it('shows a calendar date as written, whatever the time zone', () => {
    expect(formatDate('2026-03-14')).toMatch(/14/);
    expect(formatDate('2026-01-01')).toMatch(/2026/);
    expect(formatDate('2026-12-31')).toMatch(/31/);
  });
});

describe('insight wording', () => {
  it('says when a batch expires, in plain words', () => {
    expect(formatExpiry(-3)).toBe('Expired 3 days ago');
    expect(formatExpiry(-1)).toBe('Expired yesterday');
    expect(formatExpiry(0)).toBe('Expires today');
    expect(formatExpiry(1)).toBe('Expires tomorrow');
    expect(formatExpiry(12)).toBe('Expires in 12 days');
  });

  it('counts days since the last sale', () => {
    const now = '2026-12-19T12:00:00Z';
    expect(formatDaysAgo('2026-12-19T01:00:00Z', now)).toBe('today');
    expect(formatDaysAgo('2026-12-18T01:00:00Z', now)).toBe('yesterday');
    expect(formatDaysAgo('2026-11-13T12:00:00Z', now)).toBe('36 days ago');
    expect(formatDaysAgo('2026-12-25T12:00:00Z', now)).toBe('today');
  });

  it('says how long the stock lasts', () => {
    expect(formatLasts(0)).toBe('Lasts less than a day');
    expect(formatLasts(1)).toBe('Lasts about a day');
    expect(formatLasts(6)).toBe('Lasts about 6 days');
  });
});

describe('formatAmount', () => {
  it('leaves out the unit for things counted by the piece', () => {
    expect(formatAmount(12, 'unit')).toBe('12');
    expect(formatAmount(2.5, 'kg')).toBe('2.5 kg');
  });
});
