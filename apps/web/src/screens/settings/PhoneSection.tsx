import type { Settings } from '@invoice-to-stock/shared';
import { useState } from 'react';
import { Field } from '../../components/Field';
import { QrCode } from '../../components/QrCode';

const STORAGE_KEY = 'its.phoneAddress';
const ON_THIS_COMPUTER = ['localhost', '127.0.0.1', '[::1]'];

function readStored(): string {
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function store(value: string) {
  try {
    window.localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Private browsing can refuse storage; the address just will not be remembered.
  }
}

/** "192.168.1.20" becomes "http://192.168.1.20:3000", using the port this page is on. Anything unusable gives null. */
export function addressFromTyped(text: string, pagePort: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    if (!url.hostname) return null;
    if (!url.port && pagePort && url.protocol === 'http:') url.port = pagePort;
    return url.origin + (url.pathname === '/' ? '' : url.pathname.replace(/\/$/, ''));
  } catch {
    return null;
  }
}

export function PhoneSection({ connection }: { connection: Settings['connection'] }) {
  const here = window.location;
  const onThisComputerOnly = ON_THIS_COMPUTER.includes(here.hostname);
  const [typed, setTyped] = useState(readStored);

  const known = connection.lanUrls[0] ?? (onThisComputerOnly ? null : here.origin + here.pathname.replace(/\/$/, ''));
  const needsTyping = known === null;
  const address = known ?? addressFromTyped(typed, here.port);

  return (
    <section className="panel" aria-labelledby="phone-title">
      <h2 id="phone-title">Connect your phone</h2>
      <p>
        Open the app on your phone to photograph invoices as the delivery arrives. Your phone and this computer need to
        be on the same wifi.
      </p>

      {needsTyping && (
        <Field
          label="This computer's address on your wifi"
          hint="This page was opened as localhost, which only works on this computer. Type the address your computer has on the wifi, for example 192.168.1.20."
        >
          {(props) => (
            <input
              {...props}
              value={typed}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="192.168.1.20"
              onChange={(event) => {
                setTyped(event.target.value);
                store(event.target.value);
              }}
            />
          )}
        </Field>
      )}

      {address && (
        <div className="phone">
          <QrCode value={address} label={`QR code that opens ${address}`} />
          <div className="phone-text">
            <p>Point your phone's camera at the code, or type this address into its browser:</p>
            <p>
              <code className="address">{address}</code>
            </p>
          </div>
        </div>
      )}

      {connection.lanUrls.length > 1 && (
        <p className="fine-print">
          This computer has other addresses too:{' '}
          {connection.lanUrls.slice(1).map((url, index) => (
            <span key={url}>
              {index > 0 && ', '}
              <code>{url}</code>
            </span>
          ))}
          .
        </p>
      )}

      {!connection.secure && (
        <p className="note">
          On this kind of address (starting with http://) the phone can take a photo of an invoice, but it cannot use
          the live camera view for scanning. For live scanning, use an https address.
        </p>
      )}

      <details className="more">
        <summary>The phone cannot open the address</summary>
        <div className="answer">
          <ul>
            <li>Check that the phone is on the same wifi as this computer, and not a separate guest network.</li>
            <li>
              By default the app only answers on this computer. To let phones in, add <code>BIND_ADDRESS=0.0.0.0</code>{' '}
              to your <code>.env</code> file and restart the app. Only do this on a wifi network you trust.
            </li>
            <li>
              If the computer asks whether to allow the app through its firewall, allow it on private networks.
            </li>
            <li>
              To find this computer's address: on Windows, run <code>ipconfig</code> and look for IPv4 Address. On a Mac,
              open System Settings, Wi-Fi, Details. On Linux, run <code>hostname -I</code>.
            </li>
          </ul>
        </div>
      </details>
    </section>
  );
}
