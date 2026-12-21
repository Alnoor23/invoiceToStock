// Draws the pictures the tests upload: phone-style photos of invoices with a real, scannable fiscal QR code,
// and a short "camera" video of one for the fake webcam. Run by global-setup; the output is not committed.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { buildAtQrText } from '../../packages/shared/src/index.ts';
import { makePhoto, qrSvg } from '../../apps/api/test/fixtures/photo.ts';

const out = process.argv[2];
if (!out) throw new Error('usage: make-fixtures.mts <folder>');
mkdirSync(out, { recursive: true });

const base = { issuerTaxId: '500000000', date: '2026-03-14', atcud: 'ABCD1234-1' };
const invoices: Record<string, { docNumber: string; reducedBaseCents: number; normalBaseCents: number }> = {
  // 24 × 0.62 at 6% and 6 × 2.40 at 23%: the lines the fake AI reads add up to this.
  ok: { docNumber: 'FT 2026/1', reducedBaseCents: 1488, normalBaseCents: 1440 },
  // The code says 20.00 at 23%, the lines add up to 14.40: the app has to stop and ask.
  mismatch: { docNumber: 'FT 2026/2', reducedBaseCents: 1488, normalBaseCents: 2000 },
  // Lines with a best-before date, for the insights tests.
  expiry: { docNumber: 'FT 2026/4', reducedBaseCents: 1200, normalBaseCents: 0 },
  // The AI will answer with nonsense for this one.
  unreadable: { docNumber: 'FT 2026/5', reducedBaseCents: 500, normalBaseCents: 0 },
  // A second sample for the phone-sized and keyboard tests.
  second: { docNumber: 'FT 2026/6', reducedBaseCents: 600, normalBaseCents: 0 },
};

for (const [name, invoice] of Object.entries(invoices)) {
  const text = buildAtQrText({ ...base, ...invoice });
  writeFileSync(join(out, `invoice-${name}.jpg`), await makePhoto(text, { format: 'jpeg' }));
}

// A picture with no code in it at all.
writeFileSync(join(out, 'no-code.jpg'), await sharp({ create: { width: 800, height: 1100, channels: 3, background: '#f3f3ee' } }).jpeg().toBuffer());

// What the fake webcam shows: a grey wall with an invoice's QR code held up to it.
const cameraText = buildAtQrText({ ...base, docNumber: 'FT 2026/3', atcud: 'ABCD1234-3', reducedBaseCents: 3000, normalBaseCents: 0 });
const frame = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#cfd3d6' } })
  .composite([{ input: Buffer.from(qrSvg(cameraText, 400)), left: 120, top: 40 }])
  .jpeg({ quality: 85 })
  .toBuffer();
writeFileSync(join(out, 'camera.mjpeg'), Buffer.concat(Array.from({ length: 60 }, () => frame)));

writeFileSync(join(out, 'not-a-picture.txt'), 'This is a text file, not a picture.\n');
console.log(`fixtures written to ${out}`);
