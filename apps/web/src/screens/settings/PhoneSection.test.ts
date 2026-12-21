import { describe, expect, it } from 'vitest';
import { addressFromTyped } from './PhoneSection';

describe('addressFromTyped', () => {
  it('adds http:// and the port of the page to a bare address', () => {
    expect(addressFromTyped('192.168.1.20', '3000')).toBe('http://192.168.1.20:3000');
  });

  it('keeps a port that was typed', () => {
    expect(addressFromTyped('192.168.1.20:8080', '3000')).toBe('http://192.168.1.20:8080');
  });

  it('accepts a full address and drops a trailing slash', () => {
    expect(addressFromTyped('http://shop.local:3000/', '3000')).toBe('http://shop.local:3000');
    expect(addressFromTyped('https://stock.example.com/', '')).toBe('https://stock.example.com');
  });

  it('does not add the port to an https address', () => {
    expect(addressFromTyped('https://stock.example.com', '3000')).toBe('https://stock.example.com');
  });

  it('tolerates spaces around what was typed', () => {
    expect(addressFromTyped('  192.168.1.20  ', '3000')).toBe('http://192.168.1.20:3000');
  });

  it.each(['', '   ', 'http://', 'javascript:alert(1)', 'not a host name', '192.168.1.20:99999'])('gives nothing for %j', (text) => {
    expect(addressFromTyped(text, '3000')).toBeNull();
  });
});
