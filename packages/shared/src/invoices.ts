import { z } from 'zod';
import { optionalText, requiredText } from './catalog';
import { isValidGtin } from './gtin';
import { VAT_RATES, stockEffectOf, type AtQr } from './at-qr';
import { verifyLinesAgainstQr, type QrVerification } from './qr-verify';

// ---- Vocabulary ----

export const INVOICE_STATUSES = ['draft', 'posted', 'rejected'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/** qr = scanned live, photo = picture uploaded, manual = typed in, sample = demo sample. */
export const INVOICE_SOURCES = ['qr', 'photo', 'manual', 'sample'] as const;
export type InvoiceSource = (typeof INVOICE_SOURCES)[number];

export const MATCH_METHODS = ['ean', 'supplier_code', 'fuzzy', 'llm', 'manual'] as const;
export type MatchMethod = (typeof MATCH_METHODS)[number];

export const LINE_REVIEW_STATUSES = ['pending', 'confirmed', 'skipped'] as const;

export const MAX_INVOICE_LINES = 300;
export const MAX_INVOICE_PAGES = 6;

/** Every VAT rate that exists in Portugal, for dropdowns. */
export const ALL_VAT_RATES: number[] = [
  0,
  ...new Set(Object.values(VAT_RATES).flatMap((rates) => Object.values(rates))),
].sort((a, b) => a - b);

// ---- Normalising what is read from paper ----

/** "FT  2026/17 " and "ft 2026/17" are the same document. */
export function normalizeDocNumber(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toUpperCase();
}

/** Tax numbers are compared as bare digits (an issuer may print "PT500000000"). */
export function normalizeTaxId(value: string): string {
  return value.replace(/^PT/i, '').replace(/[\s.-]/g, '');
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Use the format YYYY-MM-DD' })
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, { error: 'This date does not exist' });

// ---- Requests ----

const quantity = z
  .number({ error: 'Enter a number' })
  .refine((v) => Number.isFinite(v) && v > 0 && v <= 99_999_999, { error: 'Enter a quantity above zero' })
  .refine((v) => Math.round(v * 1000) / 1000 === v, { error: 'Use at most 3 decimals' });

const money = z
  .number({ error: 'Enter a number' })
  .refine((v) => Number.isFinite(v) && v >= 0 && v <= 99_999_999, { error: 'Enter a price of zero or more' })
  .refine((v) => Math.round(v * 10_000) / 10_000 === v, { error: 'Use at most 4 decimals' });

const eanOrNull = optionalText(14)
  .nullable()
  .refine((v) => v === null || isValidGtin(v), { error: 'Not a valid barcode. Check the digits' });

export const invoiceLineInputSchema = z.object({
  /** Present for lines that already exist, so what the person chose is kept when other lines change. */
  id: z.uuid().optional(),
  description: requiredText('a description', 300),
  supplierCode: optionalText(60).nullable().default(null),
  ean: eanOrNull.default(null),
  quantity,
  unit: optionalText(20).nullable().default(null),
  /** Price per invoice unit before VAT, in euros. */
  unitPrice: money.nullable().default(null),
  /** In percent, for example 23. */
  vatRate: z.number().min(0).max(100).nullable().default(null),
  /** The line's net amount as printed. */
  lineTotalCents: z.number().int().min(0).max(99_999_999_999).nullable().default(null),
  /** Stock units in each invoice unit: a box of 12 has pack size 12. */
  packSize: quantity.default(1),
  expiryDate: isoDate.nullable().default(null),
  productId: z.uuid().nullable().default(null),
  skipped: z.boolean().default(false),
  /** The person has checked the suggested product for this line. */
  confirmed: z.boolean().default(false),
});
export type InvoiceLineInput = z.input<typeof invoiceLineInputSchema>;

export const invoiceLinesReplaceSchema = z.object({
  lines: z.array(invoiceLineInputSchema).max(MAX_INVOICE_LINES, { error: `At most ${MAX_INVOICE_LINES} lines` }),
});

const docNumberField = z
  .string()
  .trim()
  .max(60, { error: 'Use at most 60 characters' })
  .transform((v) => (v === '' ? null : normalizeDocNumber(v)));

export const invoiceHeaderFields = {
  supplierName: optionalText(200).nullable(),
  supplierTaxId: optionalText(20).nullable(),
  docNumber: docNumberField.nullable(),
  docType: optionalText(4).nullable(),
  issueDate: isoDate.nullable(),
};

export const invoiceUpdateSchema = z
  .object(invoiceHeaderFields)
  .partial()
  .refine((value) => Object.keys(value).length > 0, { error: 'Nothing to update' });
export type InvoiceUpdate = z.input<typeof invoiceUpdateSchema>;

/** Starting an invoice by typing it in. */
export const invoiceManualCreateSchema = z.object({
  supplierName: invoiceHeaderFields.supplierName.optional(),
  supplierTaxId: invoiceHeaderFields.supplierTaxId.optional(),
  docNumber: invoiceHeaderFields.docNumber.optional(),
  issueDate: invoiceHeaderFields.issueDate.optional(),
});

/** Starting an invoice from the text of a QR code scanned live. */
export const invoiceQrCreateSchema = z.object({
  text: z.string().trim().min(1, { error: 'The code is empty' }).max(2000, { error: 'The code is too long' }),
});

export const invoiceConfirmSchema = z.object({
  /** Required when the lines do not add up to the totals in the invoice's QR code. */
  acceptMismatch: z.boolean().default(false),
});

export type InvoiceConfirmInput = z.input<typeof invoiceConfirmSchema>;

export const invoiceListQuerySchema = z.object({
  status: z.enum(INVOICE_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

// ---- Responses ----

export interface InvoiceLine {
  id: string;
  lineNo: number;
  description: string;
  supplierCode: string | null;
  ean: string | null;
  quantity: number;
  unit: string | null;
  unitPrice: number | null;
  vatRate: number | null;
  lineTotalCents: number | null;
  packSize: number;
  expiryDate: string | null;
  productId: string | null;
  productName: string | null;
  matchMethod: MatchMethod | null;
  matchConfidence: number | null;
  /** How sure the reader was about this line, 0 to 1. Null for typed lines. */
  confidence: number | null;
  skipped: boolean;
  confirmed: boolean;
}

export interface InvoiceIssue {
  code: InvoiceIssueCode;
  severity: 'error' | 'warning' | 'info';
  message: string;
  lineNo?: number;
}

export interface InvoicePage {
  pageNo: number;
  width: number;
  height: number;
}

export interface InvoiceSummary {
  id: string;
  status: InvoiceStatus;
  source: InvoiceSource;
  docType: string | null;
  docNumber: string | null;
  issueDate: string | null;
  supplierName: string | null;
  lineCount: number;
  grossCents: number | null;
  /** True when the lines were checked against the QR code and match, false when they do not, null when not checked. */
  verified: boolean | null;
  createdAt: string;
}

export interface InvoiceList {
  items: InvoiceSummary[];
  total: number;
  draftCount: number;
}

export interface InvoiceDetail extends InvoiceSummary {
  atcud: string | null;
  supplierId: string | null;
  supplierTaxId: string | null;
  qr: AtQr | null;
  verification: QrVerification | null;
  issues: InvoiceIssue[];
  /** Whether posting is allowed: no issue of severity error. */
  canPost: boolean;
  /** Posting needs the person to accept that the lines do not match the QR code. */
  needsMismatchAcceptance: boolean;
  pages: InvoicePage[];
  lines: InvoiceLine[];
  /** What happened the last time the AI read the picture. Null when it never ran. */
  extraction: { ok: boolean; message: string | null; provider: string | null } | null;
  /** What posting does: adds stock, removes it (credit note) or changes nothing (debit note). */
  stockEffect: 'in' | 'out' | 'none';
  updatedAt: string;
  postedAt: string | null;
}

export interface ScanResult {
  invoice: InvoiceDetail;
  /** What the scan found, for a friendly message. */
  found: { qr: boolean; lines: number };
  /** Something worth telling the person about this scan, or null. */
  notice: string | null;
}

// ---- Checks ----

export type InvoiceIssueCode =
  | 'no_lines'
  | 'nothing_to_post'
  | 'missing_supplier'
  | 'missing_doc_number'
  | 'missing_date'
  | 'line_unmatched'
  | 'line_suggested'
  | 'line_invalid'
  | 'qr_mismatch'
  | 'qr_unverified'
  | 'qr_warning'
  | 'no_qr'
  | 'doc_differs_from_qr'
  | 'date_future'
  | 'line_math'
  | 'vat_rate_unknown'
  | 'expiry_before_invoice';

export interface CheckableLine {
  lineNo: number;
  description: string;
  quantity: number;
  unitPrice: number | null;
  lineTotalCents: number | null;
  vatRate: number | null;
  productId: string | null;
  /** How the product was found. Suggestions (fuzzy, llm) must be confirmed by a person; the rest are certain. */
  matchMethod: MatchMethod | null;
  confirmed: boolean;
  skipped: boolean;
  expiryDate: string | null;
}

export interface CheckableInvoice {
  docType: string | null;
  docNumber: string | null;
  issueDate: string | null;
  supplierName: string | null;
  qr: AtQr | null;
  lines: CheckableLine[];
}

export interface InvoiceChecks {
  issues: InvoiceIssue[];
  verification: QrVerification | null;
  canPost: boolean;
  needsMismatchAcceptance: boolean;
}

const KNOWN_RATES = new Set(ALL_VAT_RATES);

/**
 * Everything wrong or doubtful about an invoice. The review screen runs this as the person edits, and the server runs
 * it again before posting, so the two can never disagree about what is allowed.
 */
export function checkInvoice(invoice: CheckableInvoice, today: Date = new Date()): InvoiceChecks {
  const issues: InvoiceIssue[] = [];
  const add = (issue: InvoiceIssue) => issues.push(issue);
  const effect = stockEffectOf(invoice.docType);

  if (!invoice.supplierName?.trim()) add({ code: 'missing_supplier', severity: 'error', message: 'Enter the supplier.' });
  if (!invoice.docNumber?.trim()) add({ code: 'missing_doc_number', severity: 'error', message: 'Enter the invoice number.' });
  if (!invoice.issueDate) add({ code: 'missing_date', severity: 'error', message: 'Enter the invoice date.' });

  if (invoice.lines.length === 0) {
    add({ code: 'no_lines', severity: 'error', message: 'There are no lines yet. Add the products on the invoice.' });
  } else if (effect !== 'none' && invoice.lines.every((l) => l.skipped)) {
    add({ code: 'nothing_to_post', severity: 'error', message: 'Every line is skipped, so there is nothing to add to stock.' });
  }

  for (const line of invoice.lines) {
    const label = `Line ${line.lineNo}`;
    if (!line.description.trim()) {
      add({ code: 'line_invalid', severity: 'error', message: `${label} has no description.`, lineNo: line.lineNo });
    }
    if (!Number.isFinite(line.quantity) || line.quantity <= 0) {
      add({ code: 'line_invalid', severity: 'error', message: `${label} needs a quantity above zero.`, lineNo: line.lineNo });
    }
    if (effect !== 'none' && !line.skipped && !line.productId) {
      add({
        code: 'line_unmatched',
        severity: 'error',
        message: `${label} is not linked to a product. Choose one, create it, or skip the line.`,
        lineNo: line.lineNo,
      });
    }
    if (effect !== 'none' && !line.skipped && line.productId && (line.matchMethod === 'fuzzy' || line.matchMethod === 'llm') && !line.confirmed) {
      add({
        code: 'line_suggested',
        severity: 'error',
        message: `${label}: check that the suggested product is the right one, then confirm it.`,
        lineNo: line.lineNo,
      });
    }
    if (line.vatRate !== null && !KNOWN_RATES.has(line.vatRate)) {
      add({ code: 'vat_rate_unknown', severity: 'warning', message: `${label}: ${line.vatRate}% is not a VAT rate in use.`, lineNo: line.lineNo });
    }
    if (line.unitPrice !== null && line.lineTotalCents !== null) {
      const computed = Math.round(line.quantity * line.unitPrice * 100);
      if (Math.abs(computed - line.lineTotalCents) > Math.max(2, Math.round(Math.abs(computed) * 0.005))) {
        add({
          code: 'line_math',
          severity: 'info',
          message: `${label}: ${line.quantity} × €${line.unitPrice.toFixed(2)} is €${(computed / 100).toFixed(2)}, but the line total is €${(line.lineTotalCents / 100).toFixed(2)}. Is there a discount?`,
          lineNo: line.lineNo,
        });
      }
    }
    if (line.expiryDate && invoice.issueDate && line.expiryDate < invoice.issueDate) {
      add({ code: 'expiry_before_invoice', severity: 'warning', message: `${label}: the best-before date is earlier than the invoice date.`, lineNo: line.lineNo });
    }
  }

  const tomorrow = new Date(today.getTime() + 24 * 3600 * 1000).toISOString().slice(0, 10);
  if (invoice.issueDate && invoice.issueDate > tomorrow) {
    add({ code: 'date_future', severity: 'warning', message: 'The invoice date is in the future.' });
  }

  let verification: QrVerification | null = null;
  if (!invoice.qr) {
    add({ code: 'no_qr', severity: 'info', message: 'No invoice code was scanned, so the lines cannot be checked against the printed totals.' });
  } else {
    for (const warning of invoice.qr.warnings) add({ code: 'qr_warning', severity: 'warning', message: warning.message });
    if (invoice.docNumber && normalizeDocNumber(invoice.docNumber) !== invoice.qr.docNumber.toUpperCase()) {
      add({ code: 'doc_differs_from_qr', severity: 'warning', message: `The invoice number differs from the code, which says ${invoice.qr.docNumber}.` });
    }
    if (invoice.issueDate && invoice.issueDate !== invoice.qr.date) {
      add({ code: 'doc_differs_from_qr', severity: 'warning', message: `The date differs from the code, which says ${invoice.qr.date}.` });
    }
    verification = verifyLinesAgainstQr(
      invoice.qr,
      invoice.lines.map((l) => ({
        lineNo: l.lineNo,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        lineTotalCents: l.lineTotalCents,
        vatRate: l.vatRate,
      })),
    );
    if (verification.status === 'mismatch') {
      for (const check of verification.checks.filter((c) => !c.ok)) add({ code: 'qr_mismatch', severity: 'warning', message: check.message });
    } else if (verification.status === 'unverifiable' && invoice.lines.length > 0) {
      add({ code: 'qr_unverified', severity: 'info', message: verification.checks[0]?.message ?? 'The lines could not be checked.' });
    }
  }

  return {
    issues,
    verification,
    canPost: !issues.some((i) => i.severity === 'error'),
    needsMismatchAcceptance: verification?.status === 'mismatch',
  };
}

/** A sample invoice offered in the demo. */
export interface SampleInfo {
  id: string;
  title: string;
  blurb: string;
  tryThis: string;
  supplierName: string;
  docNumber: string;
  grossCents: number;
  lines: number;
}
