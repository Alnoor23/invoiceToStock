import { randomInt, timingSafeEqual } from 'node:crypto';

/**
 * First-run protection. Until an owner account exists, anyone who can reach the server could
 * claim it. So the server prints a random one-time code in its log at startup, and the setup
 * form must present it: only someone who can read the server's logs can create the first account.
 */
export interface SetupGate {
  /** The code to print, or null when setup is not (or no longer) possible. */
  code: string | null;
}

// No 0/O, 1/I: the code is read from a terminal and typed by hand.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateSetupCode(): string {
  const chars = Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

/** Case, spaces and hyphens do not matter when typing the code. */
function normalise(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function setupCodeMatches(expected: string | null, given: string): boolean {
  if (expected === null) return false;
  const a = Buffer.from(normalise(expected));
  const b = Buffer.from(normalise(given));
  return a.length === b.length && timingSafeEqual(a, b);
}
