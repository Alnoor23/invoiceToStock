import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Keeps secrets (AI API keys) safe at rest.
 *
 *   * AES-256-GCM: encrypts and detects tampering in one step.
 *   * A fresh random 12-byte nonce for every encryption.
 *   * The row's identity (workspace + provider) is bound in as "additional authenticated data", so a stolen
 *     ciphertext cannot be pasted into another row and still decrypt.
 *   * The master key never lives in the database (OWASP: keep keys apart from the data they protect). It comes
 *     from APP_SECRET, or from a random file in DATA_DIR that is created on first use.
 */

/** The sealed value could not be read: the master key changed, or the value was altered. */
export class VaultError extends Error {
  constructor(message = 'The saved key cannot be read. The server secret has changed, so enter the key again.') {
    super(message);
    this.name = 'VaultError';
  }
}

export interface Vault {
  /** `context` ties the value to where it is stored; the same context is needed to open it. */
  seal(plaintext: string, context: string): string;
  open(sealed: string, context: string): string;
}

const VERSION = 'v1';
const SALT = 'invoice-to-stock/vault/v1';
const MIN_SECRET_BYTES = 16;

export function createVault(masterSecret: Buffer): Vault {
  const key = Buffer.from(hkdfSync('sha256', masterSecret, SALT, 'ai-credentials', 32));

  return {
    seal(plaintext, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(context, 'utf8'));
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const tag = cipher.getAuthTag();
      return [VERSION, iv.toString('base64url'), tag.toString('base64url'), ciphertext.toString('base64url')].join('.');
    },

    open(sealed, context) {
      const parts = sealed.split('.');
      if (parts.length !== 4 || parts[0] !== VERSION) throw new VaultError();
      try {
        const [, iv, tag, ciphertext] = parts.map((part) => Buffer.from(part!, 'base64url')) as [
          Buffer,
          Buffer,
          Buffer,
          Buffer,
        ];
        const decipher = createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAAD(Buffer.from(context, 'utf8'));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
      } catch {
        throw new VaultError();
      }
    },
  };
}

export interface VaultSource {
  appSecret?: string | undefined;
  dataDir: string;
}

/**
 * The master secret: APP_SECRET when set, otherwise 32 random bytes kept in DATA_DIR/secret.key.
 * Returns null when neither is possible (for example a read-only folder), so the app still starts
 * and simply cannot store keys until the problem is fixed.
 */
export function loadMasterSecret({ appSecret, dataDir }: VaultSource): Buffer | null {
  if (appSecret) return Buffer.from(appSecret, 'utf8');

  const file = path.join(dataDir, 'secret.key');
  // A damaged or truncated file is refused rather than used: a short key would be weak.
  const readSecret = (): Buffer | null | 'missing' => {
    try {
      const secret = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64url');
      return secret.length >= MIN_SECRET_BYTES ? secret : null;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : null;
    }
  };

  const existing = readSecret();
  if (existing !== 'missing') return existing;

  try {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    // "wx" fails if the file appeared in the meantime, so two starting processes never overwrite each other's secret.
    writeFileSync(file, randomBytes(32).toString('base64url') + '\n', { flag: 'wx', mode: 0o600 });
    chmodSync(file, 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return null;
  }
  const created = readSecret();
  return created === 'missing' ? null : created;
}

export function loadVault(source: VaultSource): Vault | null {
  const secret = loadMasterSecret(source);
  return secret ? createVault(secret) : null;
}

/** The last four characters, shown so people can recognise which key is saved. */
export const keyLast4 = (apiKey: string): string => apiKey.slice(-4);
