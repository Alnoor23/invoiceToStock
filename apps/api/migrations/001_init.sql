-- Core schema for invoice-to-stock.
--
-- Conventions
--   * Every business table carries workspace_id. A self-hosted install has one workspace;
--     the public demo creates a short-lived "demo" workspace per visitor and deletes it
--     (cascading to everything below) when it expires.
--   * Money is stored as integer cents (bigint) to avoid floating point errors.
--     Unit prices keep 4 decimals because supplier prices are often fractions of a cent.
--   * Stock is never edited in place: it is the sum of append-only stock_movements.
--
-- Requires PostgreSQL 13+ (gen_random_uuid is built in).

CREATE TABLE workspaces (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  kind        text NOT NULL DEFAULT 'standard' CHECK (kind IN ('standard', 'demo')),
  country     char(2) NOT NULL DEFAULT 'PT',
  created_at  timestamptz NOT NULL DEFAULT now(),
  -- Only demo workspaces expire.
  expires_at  timestamptz,
  CHECK ((kind = 'demo') = (expires_at IS NOT NULL))
);

CREATE INDEX workspaces_expires_at_idx ON workspaces (expires_at) WHERE expires_at IS NOT NULL;

CREATE TABLE suppliers (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  name          text NOT NULL,
  -- Fiscal id (NIF in Portugal). Optional because it may be missing from a bad scan.
  tax_id        text,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX suppliers_workspace_tax_id_key ON suppliers (workspace_id, tax_id) WHERE tax_id IS NOT NULL;
CREATE INDEX suppliers_workspace_idx ON suppliers (workspace_id);

CREATE TABLE products (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  name          text NOT NULL,
  ean           text,
  -- What one unit of stock means: "unit", "kg", "l", ...
  unit          text NOT NULL DEFAULT 'unit',
  -- Optional low-stock threshold used by alerts.
  min_stock     numeric(14, 3) CHECK (min_stock IS NULL OR min_stock >= 0),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX products_workspace_ean_key ON products (workspace_id, ean) WHERE ean IS NOT NULL;
CREATE INDEX products_workspace_idx ON products (workspace_id);

-- How one supplier refers to one of your products ("their code ABC123 = our product X, sold in cases of 12").
CREATE TABLE product_aliases (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  supplier_id    uuid NOT NULL REFERENCES suppliers (id) ON DELETE CASCADE,
  product_id     uuid NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  supplier_code  text NOT NULL,
  description    text,
  -- Stock units per purchased unit: a "caixa de 12" has pack_size 12.
  pack_size      numeric(14, 3) NOT NULL DEFAULT 1 CHECK (pack_size > 0),
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, supplier_id, supplier_code)
);

CREATE INDEX product_aliases_product_idx ON product_aliases (product_id);

CREATE TABLE invoices (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id      uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  supplier_id       uuid REFERENCES suppliers (id) ON DELETE SET NULL,
  status            text NOT NULL DEFAULT 'uploaded'
                    CHECK (status IN ('uploaded', 'extracting', 'needs_review', 'approved', 'rejected', 'failed')),
  -- Where the original file lives (a path or object key, depending on the storage driver).
  file_key          text,
  file_mime         text,
  doc_number        text,
  -- Portuguese unique document code, from the invoice and its QR code.
  atcud             text,
  issue_date        date,
  currency          char(3) NOT NULL DEFAULT 'EUR',
  total_net_cents   bigint,
  total_vat_cents   bigint,
  total_gross_cents bigint,
  -- NULL = not checked, true = fiscal QR matched the extracted data, false = mismatch.
  qr_verified       boolean,
  -- List of {code, severity, message} produced by the validation checks.
  validation        jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Raw model output, kept for debugging and for evaluating extraction quality.
  extraction        jsonb,
  failure_reason    text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  approved_at       timestamptz,
  CHECK (status <> 'approved' OR approved_at IS NOT NULL)
);

-- Duplicate protection: the same supplier cannot have the same document number twice.
CREATE UNIQUE INDEX invoices_supplier_doc_number_key
  ON invoices (workspace_id, supplier_id, doc_number)
  WHERE supplier_id IS NOT NULL AND doc_number IS NOT NULL;
CREATE INDEX invoices_workspace_status_idx ON invoices (workspace_id, status, created_at DESC);

CREATE TABLE invoice_lines (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id        uuid NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
  line_no           integer NOT NULL CHECK (line_no > 0),
  description       text NOT NULL,
  supplier_code     text,
  ean               text,
  quantity          numeric(14, 3) NOT NULL,
  unit              text,
  unit_price        numeric(14, 4),
  vat_rate          numeric(5, 2) CHECK (vat_rate IS NULL OR vat_rate >= 0),
  line_total_cents  bigint,
  -- How sure the extractor is about this line (0..1). Low values go to the review queue.
  confidence        numeric(4, 3) CHECK (confidence IS NULL OR confidence BETWEEN 0 AND 1),
  product_id        uuid REFERENCES products (id) ON DELETE SET NULL,
  match_method      text CHECK (match_method IN ('ean', 'supplier_code', 'fuzzy', 'llm', 'manual')),
  match_confidence  numeric(4, 3) CHECK (match_confidence IS NULL OR match_confidence BETWEEN 0 AND 1),
  review_status     text NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'confirmed', 'skipped')),
  UNIQUE (invoice_id, line_no)
);

CREATE INDEX invoice_lines_product_idx ON invoice_lines (product_id);

-- Append-only ledger. Current stock = SUM(quantity_delta). Mistakes are fixed with a new
-- 'correction' movement, never by editing history.
CREATE TABLE stock_movements (
  id               bigserial PRIMARY KEY,
  workspace_id     uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  -- No ON DELETE action on purpose: a product or invoice line that has stock history cannot be
  -- deleted on its own. Only deleting the whole workspace removes the ledger.
  product_id       uuid NOT NULL REFERENCES products (id),
  quantity_delta   numeric(14, 3) NOT NULL CHECK (quantity_delta <> 0),
  reason           text NOT NULL CHECK (reason IN ('invoice', 'sale', 'stocktake', 'expiry', 'adjustment', 'correction')),
  invoice_line_id  uuid REFERENCES invoice_lines (id),
  note             text,
  created_at       timestamptz NOT NULL DEFAULT now()
);

-- An invoice line can only be posted to stock once.
CREATE UNIQUE INDEX stock_movements_invoice_line_key
  ON stock_movements (invoice_line_id)
  WHERE invoice_line_id IS NOT NULL AND reason = 'invoice';
CREATE INDEX stock_movements_product_idx ON stock_movements (product_id, created_at);

-- History is immutable. Deleting a whole workspace is still allowed: the delete then arrives
-- through a foreign-key cascade, where pg_trigger_depth() is greater than 1.
CREATE FUNCTION reject_stock_movement_change() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'stock_movements is append-only: add a correction movement instead';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER stock_movements_append_only
  BEFORE UPDATE OR DELETE ON stock_movements
  FOR EACH ROW EXECUTE FUNCTION reject_stock_movement_change();

CREATE VIEW product_stock AS
SELECT
  p.id AS product_id,
  p.workspace_id,
  p.name,
  p.unit,
  p.min_stock,
  COALESCE(SUM(m.quantity_delta), 0)::numeric(14, 3) AS quantity
FROM products p
LEFT JOIN stock_movements m ON m.product_id = p.id
GROUP BY p.id;

CREATE TABLE audit_log (
  id            bigserial PRIMARY KEY,
  workspace_id  uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  actor         text NOT NULL DEFAULT 'system',
  action        text NOT NULL,
  entity        text NOT NULL,
  entity_id     text,
  details       jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX audit_log_workspace_idx ON audit_log (workspace_id, created_at DESC);
