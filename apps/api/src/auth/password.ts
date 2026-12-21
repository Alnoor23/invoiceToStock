import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/**
 * Password hashing with scrypt, which ships with Node (no native module to compile).
 * N=2^15, r=8, p=3 is one of the equivalent settings in the OWASP Password Storage Cheat Sheet
 * (32 MiB of memory per hash). The parameters are stored inside every hash, so they can be raised
 * later without breaking existing passwords.
 */
export interface ScryptParams {
  N: number;
  r: number;
  p: number;
}

export const DEFAULT_SCRYPT_PARAMS: ScryptParams = { N: 2 ** 15, r: 8, p: 3 };

const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const PREFIX = 'scrypt';

function derive(password: string, salt: Buffer, keyLength: number, { N, r, p }: ScryptParams): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    // scrypt needs about 128*N*r bytes; allow double that as headroom (Node's default cap is only 32 MiB).
    scrypt(password, salt, keyLength, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    );
  });
}

export async function hashPassword(password: string, params: ScryptParams = DEFAULT_SCRYPT_PARAMS): Promise<string> {
  const salt = randomBytes(SALT_LENGTH);
  const key = await derive(password, salt, KEY_LENGTH, params);
  return [PREFIX, params.N, params.r, params.p, salt.toString('base64'), key.toString('base64')].join('$');
}

interface ParsedHash {
  params: ScryptParams;
  salt: Buffer;
  key: Buffer;
}

function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== PREFIX) return null;
  const [N, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const validParam = (value: number, max: number) => Number.isInteger(value) && value >= 1 && value <= max;
  if (!validParam(N, 2 ** 22) || (N & (N - 1)) !== 0 || N < 2 || !validParam(r, 32) || !validParam(p, 16)) return null;
  const salt = Buffer.from(parts[4] ?? '', 'base64');
  const key = Buffer.from(parts[5] ?? '', 'base64');
  if (salt.length === 0 || key.length === 0) return null;
  return { params: { N, r, p }, salt, key };
}

let dummyHash: Promise<string> | undefined;

/**
 * Check a password. Pass `null` when the account does not exist: a throwaway hash is checked
 * instead, so "no such user" and "wrong password" take the same time and cannot be told apart.
 */
export async function verifyPassword(password: string, stored: string | null): Promise<boolean> {
  const target = stored ?? (await (dummyHash ??= hashPassword('not-a-real-password')));
  const parsed = parseHash(target);
  if (!parsed) return false;
  const candidate = await derive(password, parsed.salt, parsed.key.length, parsed.params);
  return timingSafeEqual(candidate, parsed.key) && stored !== null;
}

const READABLE = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A random password that is easy to read aloud: no 0/O, 1/l/I. Used by the reset-password command. */
export function generatePassword(length = 16): string {
  const bytes = randomBytes(length * 2);
  let out = '';
  for (const byte of bytes) {
    // Reject values that would bias the choice (256 is not a multiple of the alphabet size).
    if (byte < 256 - (256 % READABLE.length)) out += READABLE[byte % READABLE.length];
    if (out.length === length) break;
  }
  return out.length === length ? out : generatePassword(length);
}
