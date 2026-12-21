import { buildAtQrText, centsToAmount, makeEan13, nifCheckDigit } from '@invoice-to-stock/shared';

/**
 * The three sample invoices of the public demo.
 *
 * Everything on them is invented: the suppliers, their tax numbers (valid in form, assigned to nobody), the products and
 * the prices. Each picture has a real, scannable QR code in the Portuguese format. The pictures are drawn by
 * `scripts/make-sample-invoices.mts` from this same data, so the print, the QR code and the saved AI reading cannot drift apart.
 */

export interface SampleLine {
  code: string;
  /** Printed on the invoice. Leave out for supplier-code-only lines. */
  ean?: string;
  description: string;
  quantity: number;
  unit: string;
  /** Before VAT, in euros. */
  unitPrice: number;
  vatRate: 6 | 13 | 23;
  /** Best-before date, printed on the line. */
  expiryDate?: string;
  /** How the saved AI reading differs from the print, to show the check catching a misread. */
  misread?: { unitPrice: number };
}

export interface SampleInvoice {
  id: 'aurora' | 'atlantico' | 'vale';
  title: string;
  /** One sentence about the invoice. */
  blurb: string;
  /** What to try with it. */
  tryThis: string;
  supplier: { name: string; address: string[]; taxId: string };
  docNumber: string;
  date: string;
  atcud: string;
  lines: SampleLine[];
}

export interface Taxed {
  netCents: number;
  vatCents: number;
  grossCents: number;
  bands: { rate: 6 | 13 | 23; baseCents: number; vatCents: number }[];
}

const withCheckDigit = (firstEight: string): string => `${firstEight}${nifCheckDigit(firstEight)}`;

/** The shop the invoices are addressed to. */
export const SAMPLE_BUYER = { name: 'Mini-mercado Exemplo', taxId: withCheckDigit('50000009') };

// The first EANs belong to the demo shop's own products (see demo/seed.ts), so those lines are found by barcode.
const demoEan = (n: number): string => makeEan13(`200${String(n).padStart(9, '0')}`);

export const SAMPLES: readonly SampleInvoice[] = [
  {
    id: 'aurora',
    title: 'A clean delivery',
    blurb: 'Five grocery lines from Distribuição Aurora. Every product has a barcode printed on the invoice.',
    tryThis: 'Every line is matched by its barcode and the total agrees with the QR code. Press Add to stock.',
    supplier: { name: 'Distribuição Aurora, Lda', address: ['Rua do Comércio 118', '2620-123 Ramada'], taxId: withCheckDigit('50000001') },
    docNumber: 'FT A2026/2314',
    date: '2026-12-09',
    atcud: 'XJQ9R4T2-2314',
    lines: [
      { code: 'AU-0412', ean: demoEan(2), description: 'Pão de forma', quantity: 12, unit: 'un', unitPrice: 1.05, vatRate: 6 },
      { code: 'AU-0877', ean: demoEan(5), description: 'Azeite virgem extra 750 ml', quantity: 12, unit: 'un', unitPrice: 5.79, vatRate: 6 },
      { code: 'AU-0103', ean: demoEan(1), description: 'Leite meio-gordo 1 L', quantity: 24, unit: 'un', unitPrice: 0.62, vatRate: 6 },
      { code: 'AU-2210', ean: demoEan(15), description: 'Detergente da loiça 750 ml', quantity: 6, unit: 'un', unitPrice: 1.45, vatRate: 23 },
      { code: 'AU-2231', ean: demoEan(14), description: 'Papel higiénico, 4 rolos', quantity: 12, unit: 'un', unitPrice: 1.89, vatRate: 23 },
    ],
  },
  {
    id: 'atlantico',
    title: 'A price the AI misread',
    blurb: 'Drinks from Bebidas Atlântico. The saved AI reading has one price wrong, as a real one sometimes does.',
    tryThis: 'The check says the lines do not match the QR code. Compare with the picture, fix the beer price, and it turns green.',
    supplier: { name: 'Bebidas Atlântico, Lda', address: ['Zona Industrial, Lote 9', '2710-297 Sintra'], taxId: withCheckDigit('50000002') },
    docNumber: 'FT B2026/871',
    date: '2026-12-10',
    atcud: 'KD3M8V5W-871',
    lines: [
      { code: 'BA-C033', description: 'Cerveja Lager lata 33cl', quantity: 96, unit: 'un', unitPrice: 0.52, vatRate: 23, misread: { unitPrice: 0.62 } },
      { code: 'BA-A150', description: 'Água mineral 1.5L', quantity: 120, unit: 'un', unitPrice: 0.23, vatRate: 6 },
      { code: 'BA-S100', description: 'Sumo laranja 1L', quantity: 24, unit: 'un', unitPrice: 0.89, vatRate: 13 },
    ],
  },
  {
    id: 'vale',
    title: 'Fresh goods and a new product',
    blurb: 'Fruit and eggs from Frutas do Vale, with best-before dates. One product is not in the shop yet.',
    tryThis: 'Check the suggested match, add the apples as a new product, and see the dates carry into stock.',
    supplier: { name: 'Frutas do Vale, Lda', address: ['Estrada Nacional 8, km 41', '2550-001 Cadaval'], taxId: withCheckDigit('50000003') },
    docNumber: 'FT C2026/156',
    date: '2026-12-11',
    atcud: 'P7TN2C6H-156',
    lines: [
      { code: 'FV-BAN', description: 'Bananas', quantity: 25, unit: 'kg', unitPrice: 1.05, vatRate: 6 },
      { code: 'FV-OV12', ean: demoEan(7), description: 'Ovos classe M, dúzia', quantity: 30, unit: 'un', unitPrice: 1.89, vatRate: 6, expiryDate: '2027-01-08' },
      { code: 'FV-MG70', description: 'Maçã Gala, kg', quantity: 20, unit: 'kg', unitPrice: 1.19, vatRate: 6, expiryDate: '2027-01-05' },
    ],
  },
];

export const sampleById = (id: string): SampleInvoice | undefined => SAMPLES.find((sample) => sample.id === id);

export const lineNetCents = (line: SampleLine): number => Math.round(line.quantity * line.unitPrice * 100);

/** Totals as printed on the invoice, one VAT amount per band. */
export function taxed(sample: SampleInvoice): Taxed {
  const bases = new Map<6 | 13 | 23, number>();
  for (const line of sample.lines) bases.set(line.vatRate, (bases.get(line.vatRate) ?? 0) + lineNetCents(line));
  const bands = [...bases.entries()]
    .sort(([a], [b]) => a - b)
    .map(([rate, baseCents]) => ({ rate, baseCents, vatCents: Math.round((baseCents * rate) / 100) }));
  const netCents = bands.reduce((sum, band) => sum + band.baseCents, 0);
  const vatCents = bands.reduce((sum, band) => sum + band.vatCents, 0);
  return { netCents, vatCents, grossCents: netCents + vatCents, bands };
}

/** The text of the QR code printed on the invoice. */
export function qrTextFor(sample: SampleInvoice): string {
  const { bands } = taxed(sample);
  const base = (rate: number) => bands.find((band) => band.rate === rate)?.baseCents ?? 0;
  return buildAtQrText({
    issuerTaxId: sample.supplier.taxId,
    buyerTaxId: SAMPLE_BUYER.taxId,
    date: sample.date,
    docNumber: sample.docNumber,
    atcud: sample.atcud,
    reducedBaseCents: base(6),
    intermediateBaseCents: base(13),
    normalBaseCents: base(23),
    hashChars: 'DEMO',
    certificateNumber: '0000',
  });
}

/**
 * What an AI model would have answered when shown the picture, saved as the model's raw JSON text. It goes through
 * the same parsing and checks as a live answer. Where a line has `misread`, the saved answer carries the wrong price
 * (and the total that follows from it), exactly like a model that misread a digit.
 */
export function savedAnswerFor(sample: SampleInvoice): string {
  return JSON.stringify({
    supplier: { name: sample.supplier.name, taxId: sample.supplier.taxId },
    document: { type: 'FT', number: sample.docNumber, date: sample.date },
    pricesIncludeVat: false,
    lines: sample.lines.map((line) => {
      const price = line.misread?.unitPrice ?? line.unitPrice;
      return {
        description: line.description,
        supplierCode: line.code,
        ean: line.ean ?? null,
        quantity: line.quantity,
        unit: line.unit,
        unitPrice: price,
        vatRate: line.vatRate,
        lineTotal: Number(centsToAmount(Math.round(line.quantity * price * 100))),
        expiryDate: line.expiryDate ?? null,
        confidence: line.misread ? 0.62 : 0.96,
      };
    }),
  });
}
