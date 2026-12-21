import { describe, expect, it } from 'vitest';
import { parseHash } from './hooks';

const ID = '0b6f6c7e-5d1c-4b4f-9d0a-1f2e3d4c5b6a';

describe('reading the address', () => {
  it('opens the first tab when there is nothing, or something unknown', () => {
    expect(parseHash('')).toEqual({ route: 'stock', param: null });
    expect(parseHash('#/')).toEqual({ route: 'stock', param: null });
    expect(parseHash('#/nonsense')).toEqual({ route: 'stock', param: null });
  });

  it('knows every tab', () => {
    for (const route of ['stock', 'scan', 'insights', 'products', 'suppliers', 'settings']) {
      expect(parseHash(`#/${route}`)).toEqual({ route, param: null });
    }
  });

  it('sends old Account bookmarks to Settings', () => {
    expect(parseHash('#/account')).toEqual({ route: 'settings', param: null });
  });

  it('reads the invoice that is open under Scan', () => {
    expect(parseHash(`#/scan/${ID}`)).toEqual({ route: 'scan', param: ID });
    expect(parseHash(`#/scan/${ID.toUpperCase()}`)).toEqual({ route: 'scan', param: ID });
  });

  it('ignores anything that is not an invoice id, and ids on other tabs', () => {
    expect(parseHash('#/scan/hello')).toEqual({ route: 'scan', param: null });
    expect(parseHash('#/scan/../../etc')).toEqual({ route: 'scan', param: null });
    expect(parseHash(`#/products/${ID}`)).toEqual({ route: 'products', param: null });
  });
});
