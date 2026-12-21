import { describe, expect, it } from 'vitest';
import { detectLanUrls } from '../src/connection.js';

describe('detectLanUrls', () => {
  it('uses LAN_URL exactly when it is set, without a trailing slash', () => {
    expect(detectLanUrls({ LAN_URL: 'http://192.168.1.20:3000/', HOST: '127.0.0.1', PORT: 3000, BASE_PATH: '' })).toEqual(['http://192.168.1.20:3000']);
  });

  it('offers nothing when the app only listens on this computer, so no unreachable address is shown', () => {
    for (const HOST of ['127.0.0.1', 'localhost', '::1']) {
      expect(detectLanUrls({ LAN_URL: undefined, HOST, PORT: 3000, BASE_PATH: '' })).toEqual([]);
    }
  });

  it('adds the folder the app lives in to detected addresses, but never to an address typed in LAN_URL', () => {
    for (const url of detectLanUrls({ LAN_URL: undefined, HOST: '0.0.0.0', PORT: 4321, BASE_PATH: '/demo/stock' })) {
      expect(url).toMatch(/:4321\/demo\/stock$/);
    }
    expect(detectLanUrls({ LAN_URL: 'http://192.168.1.20:3000', HOST: '0.0.0.0', PORT: 3000, BASE_PATH: '/demo/stock' })).toEqual([
      'http://192.168.1.20:3000',
    ]);
  });

  it('only ever lists private addresses with the right port', () => {
    for (const url of detectLanUrls({ LAN_URL: undefined, HOST: '0.0.0.0', PORT: 4321, BASE_PATH: '' })) {
      expect(url).toMatch(/^http:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)\d+\.\d+(\.\d+)?:4321$/);
    }
  });
});
