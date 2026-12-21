import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import {
  MAX_INVOICE_PAGES,
  checkInvoice,
  invoiceConfirmSchema,
  invoiceLinesReplaceSchema,
  invoiceListQuerySchema,
  invoiceManualCreateSchema,
  invoiceQrCreateSchema,
  invoiceUpdateSchema,
  looksLikeAtQr,
  normalizeDocNumber,
  normalizeTaxId,
  parseAtQr,
  stockEffectOf,
  type AtQr,
  type InvoiceDetail,
  type InvoiceIssue,
  type InvoiceLine,
  type InvoiceList,
  type InvoiceSource,
  type InvoiceStatus,
  type InvoiceSummary,
  type MatchMethod,
  type ScanResult,
} from '@invoice-to-stock/shared';
import { aiFor } from '../ai/for-workspace.js';
import type { AiClient } from '../ai/index.js';
import { audit } from '../audit.js';
import { requireAuth } from '../auth/plugin.js';
import type { AuthContext } from '../auth/sessions.js';
import { UnsupportedImageError, prepareStoredImage, type StoredImage } from '../capture/image.js';
import { extractInvoice, type ExtractedInvoice, type ExtractionOutcome } from '../capture/extract.js';
import { matchLines } from '../capture/match.js';
import { decodeQrFromImage } from '../capture/qr-decode.js';
import type { Config } from '../config.js';
import { actorOf, assertDemoRoom, idParam } from '../data-helpers.js';
import { withTransaction, type Queryable } from '../db.js';
import { ApiError, isPgError, notFound, parse, PG_UNIQUE_VIOLATION } from '../errors.js';
import type { Vault } from '../security/vault.js';

// ---- Rows ----

type DbStatus = 'uploaded' | 'extracting' | 'needs_review' | 'approved' | 'rejected' | 'failed';

interface InvoiceRow {
  id: string;
  status: DbStatus;
  source: InvoiceSource;
  doc_type: string | null;
  doc_number: string | null;
  atcud: string | null;
  issue_date: string | null;
  supplier_id: string | null;
  supplier_tax_id: string | null;
  supplier_name: string | null;
  qr: AtQr | null;
  total_gross_cents: string | null;
  qr_verified: boolean | null;
  extraction: { ok: boolean; message?: string; provider?: string } | null;
  created_at: Date;
  updated_at: Date;
  approved_at: Date | null;
}

/** The invoice columns the API reads, optionally prefixed with a table alias. */
const invoiceColumns = (alias = ''): string => {
  const p = alias ? `${alias}.` : '';
  return `${p}id, ${p}status, ${p}source, ${p}doc_type, ${p}doc_number, ${p}atcud, to_char(${p}issue_date, 'YYYY-MM-DD') AS issue_date,
  ${p}supplier_id, ${p}supplier_tax_id, ${p}supplier_name, ${p}qr, ${p}total_gross_cents, ${p}qr_verified, ${p}extraction,
  ${p}created_at, ${p}updated_at, ${p}approved_at`;
};

interface LineDbRow {
  id: string;
  line_no: number;
  description: string;
  supplier_code: string | null;
  ean: string | null;
  quantity: string;
  unit: string | null;
  unit_price: string | null;
  vat_rate: string | null;
  line_total_cents: string | null;
  pack_size: string;
  expiry_date: string | null;
  product_id: string | null;
  product_name: string | null;
  match_method: MatchMethod | null;
  match_confidence: string | null;
  confidence: string | null;
  review_status: 'pending' | 'confirmed' | 'skipped';
}

const LINE_SELECT = `SELECT l.id, l.line_no, l.description, l.supplier_code, l.ean, l.quantity, l.unit, l.unit_price, l.vat_rate,
  l.line_total_cents, l.pack_size, to_char(l.expiry_date, 'YYYY-MM-DD') AS expiry_date, l.product_id, p.name AS product_name,
  l.match_method, l.match_confidence, l.confidence, l.review_status
  FROM invoice_lines l LEFT JOIN products p ON p.id = l.product_id`;

const num = (value: string | null): number | null => (value === null ? null : Number(value));

const toLine = (row: LineDbRow): InvoiceLine => ({
  id: row.id,
  lineNo: row.line_no,
  description: row.description,
  supplierCode: row.supplier_code,
  ean: row.ean,
  quantity: Number(row.quantity),
  unit: row.unit,
  unitPrice: num(row.unit_price),
  vatRate: num(row.vat_rate),
  lineTotalCents: num(row.line_total_cents),
  packSize: Number(row.pack_size),
  expiryDate: row.expiry_date,
  productId: row.product_id,
  productName: row.product_name,
  matchMethod: row.match_method,
  matchConfidence: num(row.match_confidence),
  confidence: num(row.confidence),
  skipped: row.review_status === 'skipped',
  confirmed: row.review_status === 'confirmed',
});

const toStatus = (status: DbStatus): InvoiceStatus =>
  status === 'approved' ? 'posted' : status === 'rejected' || status === 'failed' ? 'rejected' : 'draft';

const DB_STATUSES: Record<InvoiceStatus, DbStatus[]> = {
  draft: ['uploaded', 'extracting', 'needs_review'],
  posted: ['approved'],
  rejected: ['rejected', 'failed'],
};

// ---- Finding things ----

/** Tax numbers are compared as bare digits whatever the way they were typed ("PT 500 000 000"). */
const TAX_ID_SQL = `regexp_replace(upper(coalesce(tax_id, '')), '^PT|[ .-]', '', 'g')`;

interface SupplierRef {
  id: string;
  name: string;
}

async function findSupplier(db: Queryable, workspaceId: string, taxId: string | null, name: string | null): Promise<SupplierRef | null> {
  if (taxId) {
    const { rows } = await db.query<SupplierRef>(
      `SELECT id, name FROM suppliers WHERE workspace_id = $1 AND ${TAX_ID_SQL} = $2 LIMIT 1`,
      [workspaceId, normalizeTaxId(taxId)],
    );
    if (rows[0]) return rows[0];
  }
  if (name) {
    const { rows } = await db.query<SupplierRef>(
      'SELECT id, name FROM suppliers WHERE workspace_id = $1 AND lower(name) = lower($2) LIMIT 1',
      [workspaceId, name.trim()],
    );
    if (rows[0]) return rows[0];
  }
  return null;
}

interface DuplicateRef {
  id: string;
  status: DbStatus;
}

async function findDuplicate(
  db: Queryable,
  workspaceId: string,
  taxId: string | null,
  docNumber: string | null,
  excludeId: string | null,
): Promise<DuplicateRef | null> {
  if (!taxId || !docNumber) return null;
  const { rows } = await db.query<DuplicateRef>(
    `SELECT id, status FROM invoices
      WHERE workspace_id = $1 AND supplier_tax_id = $2 AND doc_number = $3 AND status <> 'rejected'
        AND ($4::uuid IS NULL OR id <> $4)
      LIMIT 1`,
    [workspaceId, normalizeTaxId(taxId), normalizeDocNumber(docNumber), excludeId],
  );
  return rows[0] ?? null;
}

const duplicateInvoice = (existing: DuplicateRef) =>
  new ApiError(
    409,
    'duplicate_invoice',
    toStatus(existing.status) === 'posted'
      ? 'This invoice is already in your stock records.'
      : 'This invoice has already been scanned and is waiting for review.',
    undefined,
    { existingId: existing.id, existingStatus: toStatus(existing.status) },
  );

const duplicateFor = (error: unknown): boolean => isPgError(error, PG_UNIQUE_VIOLATION) && /invoices_issuer_doc_number_key/.test(String((error as { constraint?: unknown }).constraint ?? ''));

// ---- Building responses ----

async function loadRow(db: Queryable, workspaceId: string, id: string, lock = false): Promise<InvoiceRow> {
  const { rows } = await db.query<InvoiceRow>(
    `SELECT ${invoiceColumns()} FROM invoices WHERE id = $1 AND workspace_id = $2 ${lock ? 'FOR UPDATE' : ''}`,
    [id, workspaceId],
  );
  const row = rows[0];
  if (!row) throw notFound('Invoice');
  return row;
}

async function loadDraft(db: Queryable, workspaceId: string, id: string): Promise<InvoiceRow> {
  const row = await loadRow(db, workspaceId, id, true);
  if (toStatus(row.status) !== 'draft') {
    throw new ApiError(409, 'not_a_draft', 'This invoice has already been posted and can no longer be changed.');
  }
  return row;
}

async function loadDetail(db: Queryable, workspaceId: string, id: string): Promise<InvoiceDetail> {
  const row = await loadRow(db, workspaceId, id);
  const [lines, pages] = await Promise.all([
    db.query<LineDbRow>(`${LINE_SELECT} WHERE l.invoice_id = $1 ORDER BY l.line_no`, [id]),
    db.query<{ page_no: number; width: number; height: number }>(
      'SELECT page_no, width, height FROM invoice_files WHERE invoice_id = $1 ORDER BY page_no',
      [id],
    ),
  ]);
  return toDetail(row, lines.rows.map(toLine), pages.rows.map((p) => ({ pageNo: p.page_no, width: p.width, height: p.height })));
}

function toDetail(row: InvoiceRow, lines: InvoiceLine[], pages: InvoiceDetail['pages']): InvoiceDetail {
  const status = toStatus(row.status);
  const checks = checkInvoice({
    docType: row.doc_type,
    docNumber: row.doc_number,
    issueDate: row.issue_date,
    supplierName: row.supplier_name,
    qr: row.qr,
    lines: lines.map((l) => ({
      lineNo: l.lineNo,
      description: l.description,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      lineTotalCents: l.lineTotalCents,
      vatRate: l.vatRate,
      productId: l.productId,
      matchMethod: l.matchMethod,
      confirmed: l.confirmed,
      skipped: l.skipped,
      expiryDate: l.expiryDate,
    })),
  });
  const draft = status === 'draft';
  const issues: InvoiceIssue[] = draft ? checks.issues : checks.issues.filter((i) => i.severity !== 'error');
  const extraction = row.extraction
    ? { ok: row.extraction.ok === true, message: row.extraction.message ?? null, provider: row.extraction.provider ?? null }
    : null;
  return {
    id: row.id,
    status,
    source: row.source,
    docType: row.doc_type,
    docNumber: row.doc_number,
    issueDate: row.issue_date,
    supplierName: row.supplier_name,
    lineCount: lines.length,
    grossCents: row.total_gross_cents !== null ? Number(row.total_gross_cents) : (row.qr?.grossTotalCents ?? null),
    verified: checks.verification ? (checks.verification.status === 'match' ? true : checks.verification.status === 'mismatch' ? false : null) : null,
    createdAt: row.created_at.toISOString(),
    atcud: row.atcud,
    supplierId: row.supplier_id,
    supplierTaxId: row.supplier_tax_id,
    qr: row.qr,
    verification: checks.verification,
    issues,
    canPost: draft && checks.canPost,
    needsMismatchAcceptance: draft && checks.needsMismatchAcceptance,
    pages,
    lines,
    extraction,
    stockEffect: stockEffectOf(row.doc_type),
    updatedAt: row.updated_at.toISOString(),
    postedAt: row.approved_at ? row.approved_at.toISOString() : null,
  };
}

/** Keeps the columns the list reads in step with the lines, after anything that changes them. */
async function refresh(tx: Queryable, workspaceId: string, id: string): Promise<InvoiceDetail> {
  const detail = await loadDetail(tx, workspaceId, id);
  const { rows } = await tx.query<{ updated_at: Date }>(
    'UPDATE invoices SET qr_verified = $2, validation = $3, updated_at = now() WHERE id = $1 RETURNING updated_at',
    [id, detail.verified, JSON.stringify(detail.issues)],
  );
  return { ...detail, updatedAt: rows[0]!.updated_at.toISOString() };
}

// ---- Lines ----

type ReviewStatus = 'pending' | 'confirmed' | 'skipped';

interface LineValues {
  /** Kept when a line that already exists is saved again. */
  id: string | null;
  description: string;
  supplier_code: string | null;
  ean: string | null;
  quantity: number;
  unit: string | null;
  unit_price: number | null;
  vat_rate: number | null;
  line_total_cents: number | null;
  pack_size: number;
  expiry_date: string | null;
  confidence: number | null;
  product_id: string | null;
  match_method: MatchMethod | null;
  match_confidence: number | null;
  review_status: ReviewStatus;
  /** The person cleared the product on purpose: do not suggest one again. */
  no_auto_match?: boolean;
}

/** Replaces all lines of a draft, then suggests products for the lines that have none. */
async function replaceLines(tx: Queryable, workspaceId: string, invoice: InvoiceRow, values: LineValues[]): Promise<void> {
  const supplierId = invoice.supplier_id ?? (await findSupplier(tx, workspaceId, invoice.supplier_tax_id, invoice.supplier_name))?.id ?? null;
  const rows = values.map((v) => ({ ...v }));

  const toMatch = rows.map((row, index) => ({ row, index })).filter(({ row }) => row.product_id === null && row.review_status !== 'skipped' && !row.no_auto_match);
  const matches = await matchLines(
    tx,
    workspaceId,
    supplierId,
    toMatch.map(({ row }) => ({ ean: row.ean, supplierCode: row.supplier_code, description: row.description })),
  );
  toMatch.forEach(({ row }, i) => {
    const match = matches[i];
    if (!match) return;
    row.product_id = match.productId;
    row.match_method = match.method;
    row.match_confidence = match.confidence;
    if (match.packSize !== null && row.pack_size === 1) row.pack_size = match.packSize;
  });

  await tx.query('DELETE FROM invoice_lines WHERE invoice_id = $1', [invoice.id]);
  if (rows.length === 0) return;
  const payload = rows.map((row, i) => ({
    id: row.id,
    line_no: i + 1,
    description: row.description,
    supplier_code: row.supplier_code,
    ean: row.ean,
    quantity: row.quantity,
    unit: row.unit,
    unit_price: row.unit_price,
    vat_rate: row.vat_rate,
    line_total_cents: row.line_total_cents,
    pack_size: row.pack_size,
    expiry_date: row.expiry_date,
    confidence: row.confidence,
    product_id: row.product_id,
    match_method: row.match_method,
    match_confidence: row.match_confidence,
    review_status: row.review_status,
  }));
  await tx.query(
    `INSERT INTO invoice_lines (id, invoice_id, line_no, description, supplier_code, ean, quantity, unit, unit_price, vat_rate,
                                line_total_cents, pack_size, expiry_date, confidence, product_id, match_method, match_confidence, review_status)
     SELECT COALESCE(x.id, gen_random_uuid()), $1, x.line_no, x.description, x.supplier_code, x.ean, x.quantity, x.unit, x.unit_price,
            x.vat_rate, x.line_total_cents, x.pack_size, x.expiry_date, x.confidence, x.product_id, x.match_method, x.match_confidence,
            x.review_status
       FROM jsonb_to_recordset($2::jsonb) AS x(
            id uuid, line_no int, description text, supplier_code text, ean text, quantity numeric, unit text, unit_price numeric,
            vat_rate numeric, line_total_cents bigint, pack_size numeric, expiry_date date, confidence numeric, product_id uuid,
            match_method text, match_confidence numeric, review_status text)`,
    [invoice.id, JSON.stringify(payload)],
  );
}

// ---- Header from a QR code or from the AI ----

function qrHeader(qr: AtQr) {
  return {
    supplier_tax_id: qr.issuerTaxId,
    doc_number: normalizeDocNumber(qr.docNumber),
    doc_type: qr.docType,
    issue_date: qr.date,
    atcud: qr.atcud !== '0' ? qr.atcud : null,
  };
}

async function setQr(tx: Queryable, workspaceId: string, invoice: InvoiceRow, qr: AtQr, rawText: string): Promise<void> {
  const header = qrHeader(qr);
  const duplicate = await findDuplicate(tx, workspaceId, header.supplier_tax_id, header.doc_number, invoice.id);
  if (duplicate) throw duplicateInvoice(duplicate);
  const known = invoice.supplier_name ? null : await findSupplier(tx, workspaceId, header.supplier_tax_id, null);
  await tx.query(
    `UPDATE invoices SET qr = $2, qr_raw = $3, supplier_tax_id = $4, doc_number = $5, doc_type = $6, issue_date = $7, atcud = $8,
            supplier_name = COALESCE(supplier_name, $9), updated_at = now()
      WHERE id = $1`,
    [invoice.id, JSON.stringify(qr), rawText, header.supplier_tax_id, header.doc_number, header.doc_type, header.issue_date, header.atcud, known?.name ?? null],
  );
}

/** Fills in what the invoice does not know yet from what the AI read. The QR code and the person's own typing win. */
async function applyExtractedHeader(tx: Queryable, workspaceId: string, invoice: InvoiceRow, read: ExtractedInvoice): Promise<void> {
  const taxId = invoice.supplier_tax_id ?? read.supplierTaxId;
  const docNumber = invoice.doc_number ?? read.docNumber;
  if (taxId !== invoice.supplier_tax_id || docNumber !== invoice.doc_number) {
    const duplicate = await findDuplicate(tx, workspaceId, taxId, docNumber, invoice.id);
    if (duplicate) throw duplicateInvoice(duplicate);
  }
  const known = invoice.supplier_name ? null : await findSupplier(tx, workspaceId, taxId, read.supplierName);
  await tx.query(
    `UPDATE invoices SET supplier_tax_id = $2, doc_number = $3, doc_type = COALESCE(doc_type, $4), issue_date = COALESCE(issue_date, $5),
            supplier_name = COALESCE(supplier_name, $6), updated_at = now()
      WHERE id = $1`,
    [invoice.id, taxId, docNumber, read.docType, read.issueDate, known?.name ?? read.supplierName],
  );
}

async function storeExtraction(tx: Queryable, id: string, outcome: ExtractionOutcome | { ok: false; kind: string; message: string }): Promise<void> {
  const summary = outcome.ok
    ? { ok: true, provider: outcome.provider, model: outcome.model, droppedLines: outcome.invoice.droppedLines, raw: outcome.raw, at: new Date().toISOString() }
    : { ok: false, kind: outcome.kind, message: outcome.message, at: new Date().toISOString() };
  await tx.query('UPDATE invoices SET extraction = $2, failure_reason = $3 WHERE id = $1', [id, JSON.stringify(summary), outcome.ok ? null : outcome.message]);
}

function extractedToValues(read: ExtractedInvoice): LineValues[] {
  return read.lines.map((line) => ({
    id: null,
    description: line.description,
    supplier_code: line.supplierCode,
    ean: line.ean,
    quantity: line.quantity,
    unit: line.unit,
    unit_price: line.unitPrice,
    vat_rate: line.vatRate,
    line_total_cents: line.lineTotalCents,
    pack_size: 1,
    expiry_date: line.expiryDate,
    confidence: line.confidence,
    product_id: null,
    match_method: null,
    match_confidence: null,
    review_status: 'pending',
  }));
}

// ---- Pictures ----

interface Upload {
  stored: StoredImage;
  qr: { text: string; parsed: AtQr } | null;
  /** A code was found but cannot be used, with the reason in words. */
  qrProblem: string | null;
}

async function readUpload(body: unknown): Promise<Upload> {
  const empty = body === undefined || body === null || body === '' || (Buffer.isBuffer(body) && body.length === 0);
  if (empty) throw new ApiError(400, 'no_file', 'No picture was received. Choose or take a photo of the invoice.');
  // A text or JSON body means the file was not a picture at all (pictures arrive with an image content type).
  if (!Buffer.isBuffer(body)) throw new ApiError(400, 'unsupported_image', 'This file is not a picture. Use a JPEG or PNG photo.');
  let stored: StoredImage;
  try {
    stored = await prepareStoredImage(body);
  } catch (error) {
    if (error instanceof UnsupportedImageError) throw new ApiError(400, 'unsupported_image', error.message);
    throw error;
  }
  const found = await decodeQrFromImage(body).catch(() => ({ text: null, all: [] as string[] }));
  if (!found.text) return { stored, qr: null, qrProblem: null };
  const result = parseAtQr(found.text);
  if (result.ok) return { stored, qr: { text: found.text, parsed: result.qr }, qrProblem: null };
  return { stored, qr: null, qrProblem: result.message };
}

async function insertPage(tx: Queryable, workspaceId: string, invoiceId: string, stored: StoredImage): Promise<number> {
  const { rows } = await tx.query<{ page_no: number }>(
    `INSERT INTO invoice_files (workspace_id, invoice_id, page_no, mime, bytes, size_bytes, sha256, width, height)
     SELECT $1, $2, COALESCE(MAX(page_no), 0) + 1, $3, $4, $5, $6, $7, $8 FROM invoice_files WHERE invoice_id = $2
     RETURNING page_no`,
    [workspaceId, invoiceId, stored.mime, stored.bytes, stored.bytes.length, stored.sha256, stored.width, stored.height],
  );
  return rows[0]!.page_no;
}

async function assertNewPhoto(tx: Queryable, workspaceId: string, sha256: string): Promise<void> {
  const { rows } = await tx.query<DuplicateRef>(
    `SELECT i.id, i.status FROM invoice_files f JOIN invoices i ON i.id = f.invoice_id
      WHERE f.workspace_id = $1 AND f.sha256 = $2 AND i.status <> 'rejected' LIMIT 1`,
    [workspaceId, sha256],
  );
  if (rows[0]) {
    throw new ApiError(409, 'duplicate_photo', 'This photo has already been added.', undefined, {
      existingId: rows[0].id,
      existingStatus: toStatus(rows[0].status),
    });
  }
}

async function insertDraft(
  tx: Queryable,
  auth: AuthContext,
  source: InvoiceSource,
  header: { supplierName?: string | null; supplierTaxId?: string | null; docNumber?: string | null; issueDate?: string | null },
): Promise<InvoiceRow> {
  await assertDemoRoom(tx, auth, 'invoices');
  const taxId = header.supplierTaxId ? normalizeTaxId(header.supplierTaxId) : null;
  const docNumber = header.docNumber ? normalizeDocNumber(header.docNumber) : null;
  const duplicate = await findDuplicate(tx, auth.workspace.id, taxId, docNumber, null);
  if (duplicate) throw duplicateInvoice(duplicate);
  const known = header.supplierName ? null : await findSupplier(tx, auth.workspace.id, taxId, null);
  const { rows } = await tx.query<{ id: string }>(
    `INSERT INTO invoices (workspace_id, status, source, supplier_tax_id, supplier_name, doc_number, issue_date)
     VALUES ($1, 'needs_review', $2, $3, $4, $5, $6) RETURNING id`,
    [auth.workspace.id, source, taxId, header.supplierName ?? known?.name ?? null, docNumber, header.issueDate ?? null],
  );
  return loadRow(tx, auth.workspace.id, rows[0]!.id);
}

// ---- AI ----

const NO_AI = 'No AI is set up, so the lines were not read from the picture. Type them in, or add a free key in Settings.';

async function readPages(db: Queryable, invoiceId: string): Promise<Buffer[]> {
  const { rows } = await db.query<{ bytes: Buffer }>('SELECT bytes FROM invoice_files WHERE invoice_id = $1 ORDER BY page_no', [invoiceId]);
  return rows.map((r) => r.bytes);
}

// ---- Routes ----

export async function invoiceRoutes(app: FastifyInstance, { db, config, vault }: { db: pg.Pool; config: Config; vault: Vault | null }) {
  // Pictures arrive as the raw request body, so no form parsing or base64 is needed and the size limit is the body limit.
  app.addContentTypeParser(
    ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/tiff', 'image/avif', 'application/octet-stream'],
    { parseAs: 'buffer' },
    (_request, body, done) => done(null, body),
  );

  const heavy = { config: { rateLimit: { max: config.AI_RATE_LIMIT_PER_MINUTE, timeWindow: '1 minute' } } };
  const who = (auth: AuthContext) => ({ workspaceId: auth.workspace.id, actor: actorOf(auth) });

  app.get('/api/invoices', async (request): Promise<InvoiceList> => {
    const auth = requireAuth(request);
    const query = parse(invoiceListQuerySchema, request.query);
    const params: unknown[] = [auth.workspace.id];
    let where = 'i.workspace_id = $1';
    if (query.status) {
      params.push(DB_STATUSES[query.status]);
      where += ` AND i.status = ANY($${params.length}::text[])`;
    }
    const [items, total, drafts] = await Promise.all([
      db.query<InvoiceRow & { line_count: number }>(
        `SELECT ${invoiceColumns('i')},
                (SELECT count(*)::int FROM invoice_lines l WHERE l.invoice_id = i.id) AS line_count
           FROM invoices i WHERE ${where}
          ORDER BY (i.status = ANY(ARRAY['uploaded','extracting','needs_review'])) DESC, i.created_at DESC, i.id
          LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, query.limit, query.offset],
      ),
      db.query<{ n: number }>(`SELECT count(*)::int AS n FROM invoices i WHERE ${where}`, params),
      db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM invoices WHERE workspace_id = $1 AND status = ANY($2::text[])`,
        [auth.workspace.id, DB_STATUSES.draft],
      ),
    ]);
    return {
      items: items.rows.map(
        (row): InvoiceSummary => ({
          id: row.id,
          status: toStatus(row.status),
          source: row.source,
          docType: row.doc_type,
          docNumber: row.doc_number,
          issueDate: row.issue_date,
          supplierName: row.supplier_name,
          lineCount: row.line_count,
          grossCents: row.total_gross_cents !== null ? Number(row.total_gross_cents) : (row.qr?.grossTotalCents ?? null),
          verified: row.qr_verified,
          createdAt: row.created_at.toISOString(),
        }),
      ),
      total: total.rows[0]?.n ?? 0,
      draftCount: drafts.rows[0]?.n ?? 0,
    };
  });

  app.get('/api/invoices/:id', async (request) => {
    const auth = requireAuth(request);
    return loadDetail(db, auth.workspace.id, idParam(request));
  });

  /** A picture of the invoice. Fixed content type and a locked-down policy, so a stored file can never run as a page. */
  app.get('/api/invoices/:id/pages/:page/image', async (request, reply) => {
    const auth = requireAuth(request);
    const id = idParam(request);
    const page = Number((request.params as { page?: string }).page);
    if (!Number.isInteger(page) || page < 1) throw notFound('Page');
    const { rows } = await db.query<{ bytes: Buffer; mime: string }>(
      'SELECT bytes, mime FROM invoice_files WHERE invoice_id = $1 AND page_no = $2 AND workspace_id = $3',
      [id, page, auth.workspace.id],
    );
    const file = rows[0];
    if (!file) throw notFound('Page');
    return reply
      .header('content-type', file.mime)
      .header('content-disposition', 'inline')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('cross-origin-resource-policy', 'same-origin')
      .send(file.bytes);
  });

  /** Start an invoice from a photo: find the QR code, keep a copy of the picture, and have the AI read the lines. */
  app.post('/api/invoices/scan', heavy, async (request, reply) => {
    const auth = requireAuth(request);
    const upload = await readUpload(request.body);

    const draft = await withTransaction(db, async (tx) => {
      await assertNewPhoto(tx, auth.workspace.id, upload.stored.sha256);
      await assertDemoRoom(tx, auth, 'invoiceFiles');
      const row = await insertDraft(tx, auth, 'photo', {});
      if (upload.qr) await setQr(tx, auth.workspace.id, row, upload.qr.parsed, upload.qr.text);
      await insertPage(tx, auth.workspace.id, row.id, upload.stored);
      await audit(tx, who(auth), 'invoice.scanned', 'invoice', row.id, { qr: upload.qr !== null });
      return loadRow(tx, auth.workspace.id, row.id);
    });

    // The AI call can take many seconds, so it runs outside any transaction.
    const { client, problem } = await aiFor(db, config, vault, auth.workspace);
    let outcome: ExtractionOutcome | { ok: false; kind: string; message: string } | null = null;
    if (client) outcome = await extractInvoice({ client, images: [upload.stored.bytes], qr: draft.qr });

    let notice: string | null = upload.qrProblem;
    try {
      const detail = await withTransaction(db, async (tx) => {
        const row = await loadRow(tx, auth.workspace.id, draft.id, true);
        if (outcome) {
          await storeExtraction(tx, row.id, outcome);
          if (outcome.ok) {
            await applyExtractedHeader(tx, auth.workspace.id, row, outcome.invoice);
            await replaceLines(tx, auth.workspace.id, await loadRow(tx, auth.workspace.id, row.id), extractedToValues(outcome.invoice));
            if (outcome.invoice.droppedLines > 0) {
              notice = `${outcome.invoice.droppedLines} line${outcome.invoice.droppedLines === 1 ? '' : 's'} could not be read. Compare the list with the picture.`;
            }
          } else {
            notice = outcome.message;
          }
        } else {
          notice = problem ?? NO_AI;
        }
        return refresh(tx, auth.workspace.id, row.id);
      });
      const result: ScanResult = { invoice: detail, found: { qr: detail.qr !== null, lines: detail.lines.length }, notice };
      return reply.code(201).send(result);
    } catch (error) {
      // The AI read an invoice that is already in the system: do not leave a second copy behind.
      if (error instanceof ApiError && error.code === 'duplicate_invoice') {
        await db.query("DELETE FROM invoices WHERE id = $1 AND workspace_id = $2 AND status = 'needs_review'", [draft.id, auth.workspace.id]);
      }
      throw error;
    }
  });

  /** Start an invoice from the text of a QR code that the browser scanned live. */
  app.post('/api/invoices/qr', async (request, reply) => {
    const auth = requireAuth(request);
    const { text } = parse(invoiceQrCreateSchema, request.body);
    if (!looksLikeAtQr(text)) {
      throw new ApiError(400, 'not_invoice_code', 'This QR code is not a Portuguese invoice code. Point the camera at the code printed on the invoice.');
    }
    const result = parseAtQr(text);
    if (!result.ok) throw new ApiError(400, 'not_invoice_code', result.message);

    const detail = await withTransaction(db, async (tx) => {
      const row = await insertDraft(tx, auth, 'qr', {});
      await setQr(tx, auth.workspace.id, row, result.qr, text);
      await audit(tx, who(auth), 'invoice.scanned', 'invoice', row.id, { qr: true, live: true });
      return refresh(tx, auth.workspace.id, row.id);
    });
    const response: ScanResult = { invoice: detail, found: { qr: true, lines: 0 }, notice: null };
    return reply.code(201).send(response);
  });

  /** Start an invoice by typing it in. */
  app.post('/api/invoices/manual', async (request, reply) => {
    const auth = requireAuth(request);
    const body = parse(invoiceManualCreateSchema, request.body ?? {});
    const detail = await withTransaction(db, async (tx) => {
      const row = await insertDraft(tx, auth, 'manual', body);
      await audit(tx, who(auth), 'invoice.created', 'invoice', row.id, {});
      return refresh(tx, auth.workspace.id, row.id);
    });
    return reply.code(201).send(detail);
  });

  /** Add another page (or a better photo) to a draft. A QR code found on it is used if the invoice has none yet. */
  app.post('/api/invoices/:id/pages', heavy, async (request, reply) => {
    const auth = requireAuth(request);
    const id = idParam(request);
    const upload = await readUpload(request.body);
    const result = await withTransaction(db, async (tx) => {
      const row = await loadDraft(tx, auth.workspace.id, id);
      const { rows } = await tx.query<{ n: number }>('SELECT count(*)::int AS n FROM invoice_files WHERE invoice_id = $1', [id]);
      if ((rows[0]?.n ?? 0) >= MAX_INVOICE_PAGES) {
        throw new ApiError(409, 'too_many_pages', `An invoice can have at most ${MAX_INVOICE_PAGES} pages.`);
      }
      await assertNewPhoto(tx, auth.workspace.id, upload.stored.sha256);
      await assertDemoRoom(tx, auth, 'invoiceFiles');
      await insertPage(tx, auth.workspace.id, id, upload.stored);
      let notice: string | null = upload.qrProblem;
      if (upload.qr && !row.qr) await setQr(tx, auth.workspace.id, row, upload.qr.parsed, upload.qr.text);
      else if (upload.qr && row.qr && upload.qr.parsed.docNumber !== row.qr.docNumber) {
        notice = 'This page has a different invoice code from the first one. Is it part of the same invoice?';
      }
      return { detail: await refresh(tx, auth.workspace.id, id), notice };
    });
    const response: ScanResult = { invoice: result.detail, found: { qr: result.detail.qr !== null, lines: result.detail.lines.length }, notice: result.notice };
    return reply.code(201).send(response);
  });

  /** Read all the pictures of a draft with the AI and replace its lines with what was read. */
  app.post('/api/invoices/:id/extract', heavy, async (request): Promise<ScanResult> => {
    const auth = requireAuth(request);
    const id = idParam(request);
    const draft = await withTransaction(db, (tx) => loadDraft(tx, auth.workspace.id, id));
    const images = await readPages(db, id);
    if (images.length === 0) throw new ApiError(409, 'no_pictures', 'Add a photo of the invoice first.');
    const { client, problem } = await aiFor(db, config, vault, auth.workspace);
    if (!client) throw new ApiError(409, 'ai_not_configured', problem ?? 'No AI is set up. Add a free key in Settings, or type the lines in.');

    const outcome = await extractInvoice({ client, images, qr: draft.qr });
    let notice: string | null = null;
    const detail = await withTransaction(db, async (tx) => {
      const row = await loadDraft(tx, auth.workspace.id, id);
      await storeExtraction(tx, id, outcome);
      if (outcome.ok) {
        await applyExtractedHeader(tx, auth.workspace.id, row, outcome.invoice);
        await replaceLines(tx, auth.workspace.id, await loadRow(tx, auth.workspace.id, id), extractedToValues(outcome.invoice));
        if (outcome.invoice.droppedLines > 0) {
          notice = `${outcome.invoice.droppedLines} line${outcome.invoice.droppedLines === 1 ? '' : 's'} could not be read. Compare the list with the picture.`;
        }
      } else {
        notice = outcome.message;
      }
      return refresh(tx, auth.workspace.id, id);
    });
    return { invoice: detail, found: { qr: detail.qr !== null, lines: detail.lines.length }, notice };
  });

  app.patch('/api/invoices/:id', async (request) => {
    const auth = requireAuth(request);
    const id = idParam(request);
    const body = parse(invoiceUpdateSchema, request.body);
    try {
      return await withTransaction(db, async (tx) => {
        const row = await loadDraft(tx, auth.workspace.id, id);
        const taxId = body.supplierTaxId !== undefined ? (body.supplierTaxId ? normalizeTaxId(body.supplierTaxId) : null) : row.supplier_tax_id;
        const docNumber = body.docNumber !== undefined ? body.docNumber : row.doc_number;
        if (taxId !== row.supplier_tax_id || docNumber !== row.doc_number) {
          const duplicate = await findDuplicate(tx, auth.workspace.id, taxId, docNumber, id);
          if (duplicate) throw duplicateInvoice(duplicate);
        }
        // Naming a supplier the shop already knows by tax number fills in its name.
        let name = body.supplierName !== undefined ? body.supplierName : row.supplier_name;
        if (!name && taxId) name = (await findSupplier(tx, auth.workspace.id, taxId, null))?.name ?? null;
        await tx.query(
          `UPDATE invoices SET supplier_name = $2, supplier_tax_id = $3, doc_number = $4, doc_type = $5, issue_date = $6,
                  supplier_id = CASE WHEN $7 THEN NULL ELSE supplier_id END, updated_at = now()
            WHERE id = $1`,
          [
            id,
            name,
            taxId,
            docNumber,
            body.docType !== undefined ? body.docType?.toUpperCase() ?? null : row.doc_type,
            body.issueDate !== undefined ? body.issueDate : row.issue_date,
            body.supplierName !== undefined || body.supplierTaxId !== undefined,
          ],
        );
        return refresh(tx, auth.workspace.id, id);
      });
    } catch (error) {
      if (duplicateFor(error)) {
        const existing = await findDuplicate(db, auth.workspace.id, body.supplierTaxId ?? null, body.docNumber ?? null, id);
        throw existing ? duplicateInvoice(existing) : new ApiError(409, 'duplicate_invoice', 'This invoice is already in the system.');
      }
      throw error;
    }
  });

  app.put('/api/invoices/:id/lines', async (request) => {
    const auth = requireAuth(request);
    const id = idParam(request);
    const body = parse(invoiceLinesReplaceSchema, request.body);
    return withTransaction(db, async (tx) => {
      const row = await loadDraft(tx, auth.workspace.id, id);
      const { rows: existingRows } = await tx.query<LineDbRow>(`${LINE_SELECT} WHERE l.invoice_id = $1`, [id]);
      const existing = new Map(existingRows.map((r) => [r.id, r]));

      const productIds = [...new Set(body.lines.map((l) => l.productId).filter((p): p is string => !!p))];
      if (productIds.length > 0) {
        const { rows } = await tx.query<{ id: string }>(
          'SELECT id FROM products WHERE workspace_id = $1 AND archived_at IS NULL AND id = ANY($2::uuid[])',
          [auth.workspace.id, productIds],
        );
        const valid = new Set(rows.map((r) => r.id));
        body.lines.forEach((line, i) => {
          if (line.productId && !valid.has(line.productId)) {
            throw new ApiError(400, 'validation_error', 'Some fields need attention', { [`lines.${i}.productId`]: 'This product no longer exists or is archived' });
          }
        });
      }

      const seen = new Set<string>();
      const values = body.lines.map((line, i): LineValues => {
        const before = line.id ? existing.get(line.id) : undefined;
        if (line.id && (!before || seen.has(line.id))) {
          throw new ApiError(400, 'validation_error', 'Some fields need attention', { [`lines.${i}.id`]: 'This line does not belong to the invoice' });
        }
        if (line.id) seen.add(line.id);
        const unchanged = before !== undefined && before.product_id === line.productId;
        return {
          id: line.id ?? null,
          description: line.description,
          supplier_code: line.supplierCode,
          ean: line.ean,
          quantity: line.quantity,
          unit: line.unit,
          unit_price: line.unitPrice,
          vat_rate: line.vatRate,
          line_total_cents: line.lineTotalCents,
          pack_size: line.packSize,
          expiry_date: line.expiryDate,
          confidence: before ? num(before.confidence) : null,
          product_id: line.productId,
          match_method: line.productId === null ? null : unchanged ? before.match_method : 'manual',
          match_confidence: line.productId === null ? null : unchanged ? num(before.match_confidence) : 1,
          review_status: line.skipped ? 'skipped' : line.confirmed ? 'confirmed' : 'pending',
          no_auto_match: before !== undefined && before.product_id !== null && line.productId === null,
        };
      });
      await replaceLines(tx, auth.workspace.id, row, values);
      return refresh(tx, auth.workspace.id, id);
    });
  });

  app.delete('/api/invoices/:id', async (request, reply) => {
    const auth = requireAuth(request);
    const id = idParam(request);
    await withTransaction(db, async (tx) => {
      await loadDraft(tx, auth.workspace.id, id);
      await tx.query('DELETE FROM invoices WHERE id = $1 AND workspace_id = $2', [id, auth.workspace.id]);
      await audit(tx, who(auth), 'invoice.deleted', 'invoice', id, {});
    });
    return reply.code(204).send();
  });

  /** Add the invoice to stock. All or nothing: every line is checked, every product locked, then the movements are written. */
  app.post('/api/invoices/:id/post', async (request) => {
    const auth = requireAuth(request);
    const id = idParam(request);
    const body = parse(invoiceConfirmSchema, request.body ?? {});
    try {
      return await withTransaction(db, async (tx): Promise<InvoiceDetail> => {
        const row = await loadDraft(tx, auth.workspace.id, id);
        const detail = await loadDetail(tx, auth.workspace.id, id);
        if (!detail.canPost) {
          const errors = detail.issues.filter((i) => i.severity === 'error');
          throw new ApiError(409, 'not_ready', errors[0]?.message ?? 'This invoice is not ready to post.', undefined, { issues: errors });
        }
        if (detail.needsMismatchAcceptance && !body.acceptMismatch) {
          throw new ApiError(409, 'needs_acceptance', 'The lines do not add up to the totals in the invoice code. Check them, or confirm that you want to post anyway.', undefined, {
            issues: detail.issues.filter((i) => i.code === 'qr_mismatch'),
          });
        }

        // The supplier: the one already known, or a new one made from this invoice.
        let supplierId = row.supplier_id;
        if (!supplierId) {
          const known = await findSupplier(tx, auth.workspace.id, row.supplier_tax_id, row.supplier_name);
          if (known) supplierId = known.id;
          else {
            await assertDemoRoom(tx, auth, 'suppliers');
            const created = await tx.query<{ id: string }>(
              'INSERT INTO suppliers (workspace_id, name, tax_id) VALUES ($1, $2, $3) RETURNING id',
              [auth.workspace.id, row.supplier_name, row.supplier_tax_id],
            );
            supplierId = created.rows[0]!.id;
            await audit(tx, who(auth), 'supplier.created', 'supplier', supplierId, { name: row.supplier_name, from: 'invoice' });
          }
        }

        const effect = stockEffectOf(row.doc_type);
        const posting = detail.lines.filter((l) => !l.skipped);
        if (effect !== 'none') {
          // Lock products in a fixed order so two invoices posted at once cannot wait on each other.
          const productIds = [...new Set(posting.map((l) => l.productId!))].sort();
          for (const productId of productIds) {
            const { rows } = await tx.query<{ archived_at: Date | null }>(
              'SELECT archived_at FROM products WHERE id = $1 AND workspace_id = $2 FOR UPDATE',
              [productId, auth.workspace.id],
            );
            if (!rows[0]) throw notFound('Product');
            if (rows[0].archived_at) {
              throw new ApiError(409, 'product_archived', 'A product on this invoice has been archived. Restore it or choose another product.');
            }
          }
          await assertDemoRoom(tx, auth, 'movements', posting.length);
          const note = `Invoice ${row.doc_number ?? ''}`.trim();
          for (const line of posting) {
            const units = Math.round(line.quantity * line.packSize * 1000) / 1000;
            if (units <= 0) {
              throw new ApiError(409, 'line_too_small', `Line ${line.lineNo} adds up to less than 0.001 units of stock. Check the quantity and pack size.`);
            }
            await tx.query(
              `INSERT INTO stock_movements (workspace_id, product_id, quantity_delta, reason, invoice_line_id, note, expiry_date)
               VALUES ($1, $2, $3, 'invoice', $4, $5, $6)`,
              [auth.workspace.id, line.productId, effect === 'out' ? -units : units, line.id, note, effect === 'in' ? line.expiryDate : null],
            );
          }
          // Next time this supplier sends the same code, the product (and how many units the pack holds) is already known.
          for (const line of posting.filter((l) => l.supplierCode)) {
            await tx.query(
              `INSERT INTO product_aliases (workspace_id, supplier_id, product_id, supplier_code, description, pack_size)
               VALUES ($1, $2, $3, $4, $5, $6)
               ON CONFLICT (workspace_id, supplier_id, supplier_code)
               DO UPDATE SET product_id = EXCLUDED.product_id, description = EXCLUDED.description, pack_size = EXCLUDED.pack_size`,
              [auth.workspace.id, supplierId, line.productId, line.supplierCode, line.description, line.packSize],
            );
          }
        }

        const totals = totalsOf(detail);
        await tx.query(
          `UPDATE invoices SET status = 'approved', approved_at = now(), updated_at = now(), supplier_id = $2,
                  total_net_cents = $3, total_vat_cents = $4, total_gross_cents = $5, qr_verified = $6, validation = $7
            WHERE id = $1`,
          [id, supplierId, totals.net, totals.vat, totals.gross, detail.verified, JSON.stringify(detail.issues)],
        );
        await tx.query(
          `UPDATE invoice_lines SET review_status = CASE WHEN review_status = 'skipped' THEN 'skipped' ELSE 'confirmed' END WHERE invoice_id = $1`,
          [id],
        );
        await audit(tx, who(auth), 'invoice.posted', 'invoice', id, {
          lines: posting.length,
          effect,
          verified: detail.verified,
          acceptedMismatch: detail.needsMismatchAcceptance,
        });
        return loadDetail(tx, auth.workspace.id, id);
      });
    } catch (error) {
      if (duplicateFor(error)) {
        const row = await loadRow(db, auth.workspace.id, id);
        const existing = await findDuplicate(db, auth.workspace.id, row.supplier_tax_id, row.doc_number, id);
        throw existing ? duplicateInvoice(existing) : new ApiError(409, 'duplicate_invoice', 'This invoice is already in the system.');
      }
      throw error;
    }
  });
}

/** Net, VAT and gross for the record: the figures printed in the QR code when there is one, otherwise what the lines add up to. */
function totalsOf(detail: InvoiceDetail): { net: number | null; vat: number | null; gross: number | null } {
  const qr = detail.qr;
  if (qr && qr.grossTotalCents !== null) {
    const net = qr.regions.reduce((s, r) => s + r.exemptBaseCents + r.reduced.baseCents + r.intermediate.baseCents + r.normal.baseCents, 0);
    return { net, vat: qr.totalTaxCents, gross: qr.grossTotalCents };
  }
  let net = 0;
  let vat = 0;
  for (const line of detail.lines) {
    const lineNet = line.lineTotalCents ?? (line.unitPrice === null ? null : Math.round(line.quantity * line.unitPrice * 100));
    if (lineNet === null || line.vatRate === null) return { net: null, vat: null, gross: null };
    net += lineNet;
    vat += Math.round((lineNet * line.vatRate) / 100);
  }
  return { net, vat, gross: net + vat };
}
