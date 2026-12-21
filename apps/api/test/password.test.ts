import { describe, expect, it } from 'vitest';
import { generatePassword, hashPassword, verifyPassword } from '../src/auth/password.js';
import { generateSetupCode, setupCodeMatches } from '../src/auth/setup-code.js';
import { CHEAP_HASH } from './helpers.js';

describe('password hashing', () => {
  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('correct horse battery', CHEAP_HASH);
    expect(await verifyPassword('correct horse battery', hash)).toBe(true);
    expect(await verifyPassword('correct horse batter', hash)).toBe(false);
    expect(await verifyPassword('', hash)).toBe(false);
  });

  it('never stores the password and salts every hash differently', async () => {
    const a = await hashPassword('same password', CHEAP_HASH);
    const b = await hashPassword('same password', CHEAP_HASH);
    expect(a).not.toContain('same password');
    expect(a).not.toBe(b);
    expect(a.startsWith('scrypt$1024$8$1$')).toBe(true);
  });

  it('uses production-strength parameters by default', async () => {
    const hash = await hashPassword('x'.repeat(12));
    expect(hash.startsWith('scrypt$32768$8$3$')).toBe(true);
  });

  it('answers false for a missing account or a malformed hash, without throwing', async () => {
    expect(await verifyPassword('anything', null)).toBe(false);
    expect(await verifyPassword('anything', 'plaintext')).toBe(false);
    expect(await verifyPassword('anything', 'scrypt$3$8$1$c2FsdA==$a2V5')).toBe(false); // N not a power of two
    expect(await verifyPassword('anything', 'scrypt$1024$8$1$$')).toBe(false);
  });

  it('generates readable random passwords', () => {
    const one = generatePassword();
    expect(one).toHaveLength(16);
    expect(one).toMatch(/^[a-km-zA-HJ-NP-Z2-9]+$/); // no 0 O 1 l I
    expect(generatePassword()).not.toBe(one);
  });
});

describe('setup code', () => {
  it('looks like XXXX-XXXX-XXXX without confusing characters', () => {
    const code = generateSetupCode();
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(generateSetupCode()).not.toBe(code);
  });

  it('ignores case, spaces and hyphens when comparing', () => {
    expect(setupCodeMatches('ABCD-EFGH-JKLM', 'abcd efgh jklm')).toBe(true);
    expect(setupCodeMatches('ABCD-EFGH-JKLM', 'ABCDEFGHJKLM')).toBe(true);
    expect(setupCodeMatches('ABCD-EFGH-JKLM', 'ABCD-EFGH-JKLN')).toBe(false);
    expect(setupCodeMatches('ABCD-EFGH-JKLM', 'ABCD')).toBe(false);
  });

  it('never matches when no code is active', () => {
    expect(setupCodeMatches(null, '')).toBe(false);
    expect(setupCodeMatches(null, 'ANYTHING')).toBe(false);
  });
});
