/**
 * How alike two product names are, for suggesting which product an invoice line is.
 * Invoice wording rarely equals the shop's own ("LEITE UHT M/GORDO MIMOSA 1L" and "Leite meio gordo Mimosa 1 L"),
 * so names are reduced to plain words, compared as words and as letter pairs, and sizes must agree.
 */

const STOP_WORDS = new Set(['de', 'do', 'da', 'dos', 'das', 'com', 'sem', 'c', 's', 'e', 'a', 'o', 'un', 'und', 'uni', 'emb', 'cx', 'pack']);

/** Lower case, no accents, only letters and digits, "1,5" kept together as "1p5". */
export function normalizeName(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/(\d)[.,](\d)/g, '$1p$2')
    .replace(/(\d)\s+(l|lt|ml|cl|kg|g|gr)\b/g, '$1$2')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function nameTokens(value: string): string[] {
  return normalizeName(value)
    .split(' ')
    .filter((token) => token.length > 0 && !STOP_WORDS.has(token));
}

function bigrams(value: string): Map<string, number> {
  const counts = new Map<string, number>();
  const text = ` ${value} `;
  for (let i = 0; i < text.length - 1; i += 1) {
    const pair = text.slice(i, i + 2);
    counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  return counts;
}

function dice(a: Map<string, number>, b: Map<string, number>): number {
  let shared = 0;
  let totalA = 0;
  let totalB = 0;
  for (const count of a.values()) totalA += count;
  for (const count of b.values()) totalB += count;
  for (const [key, count] of a) shared += Math.min(count, b.get(key) ?? 0);
  return totalA + totalB === 0 ? 0 : (2 * shared) / (totalA + totalB);
}

const hasDigit = (token: string) => /\d/.test(token);

export interface PreparedName {
  text: string;
  tokens: Map<string, number>;
  sizes: Set<string>;
  pairs: Map<string, number>;
}

export function prepareName(value: string): PreparedName {
  const tokens = nameTokens(value);
  const counts = new Map<string, number>();
  for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
  return {
    text: tokens.join(' '),
    tokens: counts,
    sizes: new Set(tokens.filter(hasDigit)),
    pairs: bigrams(tokens.join(' ')),
  };
}

/** 0 (nothing in common) to 1 (the same words). Different sizes or counts, such as 1L and 0.5L, lower the score a lot. */
export function similarityPrepared(a: PreparedName, b: PreparedName): number {
  if (a.text === '' || b.text === '') return 0;
  if (a.text === b.text) return 1;
  const score = 0.5 * dice(a.tokens, b.tokens) + 0.5 * dice(a.pairs, b.pairs);
  if (a.sizes.size > 0 && b.sizes.size > 0) {
    const same = a.sizes.size === b.sizes.size && [...a.sizes].every((size) => b.sizes.has(size));
    if (!same) return score * 0.6;
  }
  return score;
}

export function similarity(a: string, b: string): number {
  return similarityPrepared(prepareName(a), prepareName(b));
}
