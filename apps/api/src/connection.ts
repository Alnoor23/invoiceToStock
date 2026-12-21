import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import type { Config } from './config.js';

const isPrivateIPv4 = (address: string): boolean => {
  const [a = 0, b = 0] = address.split('.').map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
};

/** Names of virtual network adapters (Docker, VPNs, VMs) that a phone could never reach. */
const VIRTUAL_ADAPTER = /^(docker|br-|veth|virbr|vboxnet|vmnet|vEthernet|utun|tun|tap|lo)/i;

function runsInContainer(): boolean {
  if (existsSync('/.dockerenv')) return true;
  try {
    return /docker|kubepods|containerd/.test(readFileSync('/proc/1/cgroup', 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Addresses a phone on the same wifi could open, like http://192.168.1.20:3000.
 * Inside a container the real address of the computer is invisible, so there the installer (or the owner)
 * passes it as LAN_URL; without it the list is empty and Settings explains what to do.
 */
export function detectLanUrls(config: Pick<Config, 'LAN_URL' | 'HOST' | 'PORT' | 'BASE_PATH'>): string[] {
  if (config.LAN_URL) return [config.LAN_URL.replace(/\/+$/, '')];
  if (['127.0.0.1', 'localhost', '::1'].includes(config.HOST)) return [];
  if (runsInContainer()) return [];

  const urls: string[] = [];
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    if (VIRTUAL_ADAPTER.test(name)) continue;
    for (const entry of addresses ?? []) {
      if (entry.family === 'IPv4' && !entry.internal && isPrivateIPv4(entry.address)) {
        urls.push(`http://${entry.address}:${config.PORT}${config.BASE_PATH}`);
      }
    }
  }
  return urls;
}
