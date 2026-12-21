/**
 * Draws the three demo invoice pictures into apps/api/sample-invoices/.
 * Run it again only when src/samples/data.ts changes: the pictures are committed, so nobody needs this to run the app.
 *
 *   npx tsx apps/api/scripts/make-sample-invoices.mts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { encode } from 'uqr';
import { SAMPLE_BUYER, SAMPLES, lineNetCents, qrTextFor, taxed, type SampleInvoice } from '../src/samples/data.ts';

const W = 1240;
const H = 1754;
const INK = '#1d2329';
const MUTED = '#5c6670';
const RULE = '#c9c4b6';
const SANS = "font-family=\"DejaVu Sans, Liberation Sans, sans-serif\"";
const MONO = "font-family=\"DejaVu Sans Mono, Liberation Mono, monospace\"";

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const money = (cents: number) => (cents / 100).toFixed(2).replace('.', ',');
const price = (value: number) => value.toFixed(value * 100 === Math.round(value * 100) ? 2 : 4).replace('.', ',');
const amount = (value: number) => String(value).replace('.', ',');
const day = (iso: string) => iso.split('-').reverse().join('-');

function qrGroup(text: string, x: number, y: number, size: number): string {
  const { data, size: modules } = encode(text, { ecc: 'M', border: 0 });
  const quiet = 4;
  const cell = size / (modules + 2 * quiet);
  let path = '';
  for (let r = 0; r < modules; r += 1) {
    for (let c = 0; c < modules; c += 1) {
      if (data[r]![c]) path += `M${((c + quiet) * cell).toFixed(2)} ${((r + quiet) * cell).toFixed(2)}h${cell.toFixed(2)}v${cell.toFixed(2)}h-${cell.toFixed(2)}z`;
    }
  }
  return `<g transform="translate(${x} ${y})"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></g>`;
}

function draw(sample: SampleInvoice): string {
  const totals = taxed(sample);
  const out: string[] = [];
  const text = (x: number, y: number, size: number, content: string, extra = '') =>
    out.push(`<text x="${x}" y="${y}" font-size="${size}" ${extra.includes('fill=') ? '' : `fill="${INK}"`} ${extra.includes('font-family') ? '' : SANS} ${extra}>${esc(content)}</text>`);

  out.push(`<rect width="${W}" height="${H}" fill="#fbfaf6"/>`);

  // Header
  text(70, 120, 42, sample.supplier.name, 'font-weight="700"');
  sample.supplier.address.forEach((line, i) => text(70, 168 + i * 34, 25, line, `fill="${MUTED}"`));
  text(70, 262, 25, `NIF ${sample.supplier.taxId}`);
  text(W - 70, 120, 50, 'FATURA', 'font-weight="700" text-anchor="end" letter-spacing="3"');
  text(W - 70, 172, 32, sample.docNumber, 'text-anchor="end"');
  text(W - 70, 214, 25, `Data: ${day(sample.date)}`, 'text-anchor="end"');
  text(W - 70, 250, 25, 'Original', `text-anchor="end" fill="${MUTED}"`);
  out.push(`<line x1="70" y1="300" x2="${W - 70}" y2="300" stroke="${INK}" stroke-width="3"/>`);

  // Customer
  text(70, 354, 22, 'Exmo.(s) Sr.(s)', `fill="${MUTED}"`);
  text(70, 394, 30, SAMPLE_BUYER.name, 'font-weight="700"');
  text(70, 432, 25, `NIF ${SAMPLE_BUYER.taxId}`);

  // Table head
  const top = 490;
  out.push(`<rect x="70" y="${top}" width="${W - 140}" height="52" fill="#ebe8dd"/>`);
  const head = (x: number, label: string, anchor = 'start') => text(x, top + 35, 22, label, `font-weight="700" text-anchor="${anchor}"`);
  head(86, 'Código');
  head(250, 'Descrição');
  head(770, 'Qtd.', 'end');
  head(795, 'Un.');
  head(950, 'Preço', 'end');
  head(1035, 'IVA', 'end');
  head(1160, 'Total', 'end');

  // Rows
  let y = top + 52;
  const rowHeight = 78;
  sample.lines.forEach((line) => {
    const base = y + 36;
    text(86, base, 22, line.code, MONO);
    text(250, base, 27, line.description);
    if (line.ean) text(250, base + 30, 18, `EAN ${line.ean}`, `fill="${MUTED}" ${MONO}`);
    if (line.expiryDate) text(250, base + (line.ean ? 56 : 30), 18, `Val. ${day(line.expiryDate)}`, `fill="${MUTED}"`);
    text(770, base, 27, amount(line.quantity), 'text-anchor="end"');
    text(795, base, 24, line.unit);
    text(950, base, 27, price(line.unitPrice), 'text-anchor="end"');
    text(1035, base, 27, `${line.vatRate}%`, 'text-anchor="end"');
    text(1160, base, 27, money(lineNetCents(line)), 'text-anchor="end"');
    y += rowHeight + (line.ean && line.expiryDate ? 26 : 0);
    out.push(`<line x1="70" y1="${y}" x2="${W - 70}" y2="${y}" stroke="${RULE}" stroke-width="1.5"/>`);
  });

  // Totals
  let t = y + 70;
  text(700, t, 23, 'Taxa', `fill="${MUTED}"`);
  text(900, t, 23, 'Incidência', `fill="${MUTED}" text-anchor="end"`);
  text(1030, t, 23, 'IVA', `fill="${MUTED}" text-anchor="end"`);
  for (const band of totals.bands) {
    t += 40;
    text(700, t, 25, `${band.rate}%`);
    text(900, t, 25, money(band.baseCents), 'text-anchor="end"');
    text(1030, t, 25, money(band.vatCents), 'text-anchor="end"');
  }
  t += 24;
  out.push(`<line x1="700" y1="${t}" x2="${W - 70}" y2="${t}" stroke="${INK}" stroke-width="2"/>`);
  text(700, t + 44, 25, 'Total sem IVA');
  text(W - 70, t + 44, 25, money(totals.netCents), 'text-anchor="end"');
  text(700, t + 84, 25, 'Total IVA');
  text(W - 70, t + 84, 25, money(totals.vatCents), 'text-anchor="end"');
  text(700, t + 144, 36, 'TOTAL (EUR)', 'font-weight="700"');
  text(W - 70, t + 144, 36, money(totals.grossCents), 'font-weight="700" text-anchor="end"');

  // Footer: code, ATCUD and a plain statement that this is not a real invoice
  const qrSize = 330;
  const qrY = H - 70 - qrSize - 70;
  out.push(qrGroup(qrTextFor(sample), 70, qrY, qrSize));
  text(70 + qrSize + 40, qrY + 90, 24, `ATCUD: ${sample.atcud}`, MONO);
  text(70 + qrSize + 40, qrY + 136, 22, 'Pagamento: 30 dias', `fill="${MUTED}"`);
  text(70 + qrSize + 40, qrY + 172, 22, 'Mercadoria à responsabilidade do comprador.', `fill="${MUTED}"`);
  out.push(`<line x1="70" y1="${H - 110}" x2="${W - 70}" y2="${H - 110}" stroke="${RULE}" stroke-width="1.5"/>`);
  text(W / 2, H - 66, 22, 'Documento fictício, criado só para demonstração. Não é uma fatura real.', `text-anchor="middle" fill="${MUTED}"`);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${out.join('')}</svg>`;
}

const outDir = fileURLToPath(new URL('../sample-invoices/', import.meta.url));
mkdirSync(outDir, { recursive: true });
for (const sample of SAMPLES) {
  const jpeg = await sharp(Buffer.from(draw(sample))).flatten({ background: '#fbfaf6' }).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  writeFileSync(`${outDir}${sample.id}.jpg`, jpeg);
  console.log(`${sample.id}.jpg  ${(jpeg.length / 1024).toFixed(0)} KB  total ${money(taxed(sample).grossCents)}`);
}
