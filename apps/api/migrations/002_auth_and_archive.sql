-- Accounts, sessions and product archiving.
--
--   * users: one row per login. Self-hosted installs have 'owner' users (email + password).
--     Demo visitors get a 'demo' user without credentials, inside their own sandbox workspace.
--   * sessions: server-side login sessions. Only a SHA-256 hash of the cookie token is stored,
--     so a database leak does not hand out working sessions.
--   * products.archived_at: products that have stock history cannot be deleted (the ledger is
--     append-only), so they are archived instead.

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id   uuid NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  email          text,
  -- Format: scrypt$N$r$p$salt$hash (all parameters are stored, so the cost can be raised later).
  password_hash  text,
  role           text NOT NULL CHECK (role IN ('owner', 'demo')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((role = 'demo') = (password_hash IS NULL)),
  CHECK ((role = 'demo') = (email IS NULL))
);

CREATE UNIQUE INDEX users_email_key ON users (lower(email)) WHERE email IS NOT NULL;
CREATE INDEX users_workspace_idx ON users (workspace_id);

CREATE TABLE sessions (
  token_hash    text PRIMARY KEY,
  user_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL
);

CREATE INDEX sessions_user_idx ON sessions (user_id);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

ALTER TABLE products ADD COLUMN archived_at timestamptz;

-- New columns go at the end so CREATE OR REPLACE VIEW accepts the change.
CREATE OR REPLACE VIEW product_stock AS
SELECT
  p.id AS product_id,
  p.workspace_id,
  p.name,
  p.unit,
  p.min_stock,
  COALESCE(SUM(m.quantity_delta), 0)::numeric(14, 3) AS quantity,
  p.ean,
  p.archived_at
FROM products p
LEFT JOIN stock_movements m ON m.product_id = p.id
GROUP BY p.id;
