import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, chmodSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createVault, keyLast4, loadMasterSecret, loadVault, VaultError } from '../src/security/vault.js';

const secret = Buffer.from('a-master-secret-of-sufficient-length');

describe('vault', () => {
  it('opens what it sealed', () => {
    const vault = createVault(secret);
    const sealed = vault.seal('AIzaSyExampleKey1234', 'ctx');
    expect(vault.open(sealed, 'ctx')).toBe('AIzaSyExampleKey1234');
  });

  it('never stores the plaintext and uses a fresh nonce each time', () => {
    const vault = createVault(secret);
    const a = vault.seal('AIzaSyExampleKey1234', 'ctx');
    const b = vault.seal('AIzaSyExampleKey1234', 'ctx');
    expect(a).not.toContain('AIzaSy');
    expect(a).not.toBe(b);
    expect(a.startsWith('v1.')).toBe(true);
  });

  it('refuses a value moved to a different context (another workspace or provider)', () => {
    const vault = createVault(secret);
    const sealed = vault.seal('key-for-workspace-a', 'ai-key:a:gemini');
    expect(() => vault.open(sealed, 'ai-key:b:gemini')).toThrow(VaultError);
    expect(() => vault.open(sealed, 'ai-key:a:groq')).toThrow(VaultError);
  });

  it('detects tampering with any part', () => {
    const vault = createVault(secret);
    const parts = vault.seal('some-secret-value', 'ctx').split('.');
    for (let index = 1; index <= 3; index += 1) {
      const copy = [...parts];
      const chars = copy[index]!.split('');
      chars[0] = chars[0] === 'A' ? 'B' : 'A';
      copy[index] = chars.join('');
      expect(() => vault.open(copy.join('.'), 'ctx'), `part ${index}`).toThrow(VaultError);
    }
  });

  it('refuses a different master secret and malformed input', () => {
    const sealed = createVault(secret).seal('some-secret-value', 'ctx');
    expect(() => createVault(Buffer.from('another-master-secret-entirely-diff')).open(sealed, 'ctx')).toThrow(VaultError);
    for (const junk of ['', 'v1', 'v2.a.b.c', 'v1.a.b', 'not even close']) {
      expect(() => createVault(secret).open(junk, 'ctx'), junk).toThrow(VaultError);
    }
  });

  it('says what to do when a key cannot be read', () => {
    try {
      createVault(secret).open('v1.a.b.c', 'ctx');
      expect.unreachable();
    } catch (error) {
      expect((error as Error).message).toMatch(/enter the key again/);
    }
  });

  it('shows only the last four characters', () => {
    expect(keyLast4('AIzaSyExampleKey1234')).toBe('1234');
  });
});

describe('master secret', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'its-vault-'));
  });
  afterEach(() => {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  });

  it('prefers APP_SECRET and writes nothing', () => {
    const result = loadMasterSecret({ appSecret: 'x'.repeat(40), dataDir: path.join(dir, 'data') });
    expect(result?.toString()).toBe('x'.repeat(40));
    expect(() => statSync(path.join(dir, 'data'))).toThrow();
  });

  it('creates a private random secret file once and then reuses it', () => {
    const dataDir = path.join(dir, 'data');
    const first = loadMasterSecret({ dataDir })!;
    expect(first.length).toBe(32);
    const file = path.join(dataDir, 'secret.key');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    const second = loadMasterSecret({ dataDir })!;
    expect(second.equals(first)).toBe(true);
  });

  it('keeps sealed values readable across restarts', () => {
    const dataDir = path.join(dir, 'data');
    const sealed = loadVault({ dataDir })!.seal('persisted-api-key', 'ctx');
    expect(loadVault({ dataDir })!.open(sealed, 'ctx')).toBe('persisted-api-key');
  });

  it('returns null instead of crashing when the folder cannot be written', () => {
    if (process.getuid?.() === 0) return; // root ignores permissions, so the situation cannot be created
    const locked = path.join(dir, 'locked');
    mkdirSync(locked);
    chmodSync(locked, 0o500);
    expect(loadMasterSecret({ dataDir: path.join(locked, 'data') })).toBeNull();
  });

  it('returns null for a damaged secret file instead of using a weak key', () => {
    const dataDir = path.join(dir, 'data');
    mkdirSync(dataDir);
    writeFileSync(path.join(dataDir, 'secret.key'), 'abc\n');
    expect(loadMasterSecret({ dataDir })).toBeNull();
  });

  it('writes a file that contains only the encoded secret', () => {
    const dataDir = path.join(dir, 'data');
    loadMasterSecret({ dataDir });
    expect(readFileSync(path.join(dataDir, 'secret.key'), 'utf8')).toMatch(/^[A-Za-z0-9_-]{43}\n$/);
  });
});
