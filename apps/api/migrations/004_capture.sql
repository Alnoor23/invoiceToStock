-- Capture: scanning invoices from photos and QR codes, reviewing them, and posting them to stock.

-- ---- Invoices ----

ALTER TABLE invoices
  -- qr = scanned live, photo = picture uploaded, manual = typed in, sample = demo sample.
  ADD COLUMN source           text NOT NULL DEFAULT 'manual' CHECK (source IN ('qr', 'photo', 'manual', 'sample')),
  -- FT, FS, FR, NC, ND, GT ...: decides whether posting adds stock, removes it or leaves it alone.
  ADD COLUMN doc_type         text,
  -- A draft can exist before the supplier does: keep what the invoice says about them until it is posted.
  ADD COLUMN supplier_tax_id  text,
  ADD COLUMN supplier_name    text,
  -- The text of the fiscal QR code and what it was parsed to (see packages/shared/src/at-qr.ts).
  ADD COLUMN qr_raw           text,
  ADD COLUMN qr               jsonb,
  ADD COLUMN updated_at       timestamptz NOT NULL DEFAULT now();

-- The same document from the same issuer is one invoice, however many times it is scanned.
-- Rejected ones do not count, so a bad scan can be thrown away and done again.
CREATE UNIQUE INDEX invoices_issuer_doc_number_key
  ON invoices (workspace_id, supplier_tax_id, doc_number)
  WHERE supplier_tax_id IS NOT NULL AND doc_number IS NOT NULL AND status <> 'rejected';

-- ---- Pictures of invoices ----
-- Kept in the database so a backup is one dump and the app needs no second storage service.
-- Only a compressed copy is kept (see apps/api/src/capture/image.ts).

CREATE TABLE invoice_files (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  invoice_id    uuid NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  page_no       integer NOT NULL CHECK (page_no > 0),
  mime          text NOT NULL,
  bytes         bytea NOT NULL,
  size_bytes    integer NOT NULL CHECK (size_bytes > 0),
  -- Hash of the file as uploaded, to notice the same photo being added twice.
  sha256        char(64) NOT NULL,
  width         integer NOT NULL CHECK (width > 0),
  height        integer NOT NULL CHECK (height > 0),
  created_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (invoice_id, page_no)
);

CREATE INDEX invoice_files_hash_idx ON invoice_files (workspace_id, sha256);

-- ---- Lines ----

ALTER TABLE invoice_lines
  -- Stock units per unit on the invoice: "1 caixa" of 12 is pack_size 12.
  ADD COLUMN pack_size    numeric(14, 3) NOT NULL DEFAULT 1 CHECK (pack_size > 0),
  -- Best-before date for the goods on this line, printed on the invoice or typed in.
  ADD COLUMN expiry_date  date;

-- ---- Stock ----

ALTER TABLE stock_movements
  -- Only goods coming in have an expiry date; what is left of them is worked out by selling the oldest first.
  ADD COLUMN expiry_date date,
  ADD CONSTRAINT stock_movements_expiry_only_on_arrivals CHECK (expiry_date IS NULL OR quantity_delta > 0);

CREATE INDEX stock_movements_expiry_idx ON stock_movements (workspace_id, expiry_date) WHERE expiry_date IS NOT NULL;
