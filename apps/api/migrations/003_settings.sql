-- Per-workspace settings and the saved AI provider.
--
--   * workspace_settings: look and feel. No row means "use the defaults".
--   * ai_credentials: the AI provider a shop chose in Settings. The API key is encrypted (AES-256-GCM) with a
--     key that lives outside the database (APP_SECRET or DATA_DIR/secret.key), so a database dump alone
--     does not reveal it. Only the last four characters are stored in clear, to help people recognise it.

CREATE TABLE workspace_settings (
  workspace_id  uuid PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  accent        text NOT NULL DEFAULT 'cobalt' CHECK (accent IN ('cobalt', 'teal', 'plum', 'rust', 'slate')),
  theme         text NOT NULL DEFAULT 'system' CHECK (theme IN ('system', 'light', 'dark')),
  text_size     text NOT NULL DEFAULT 'normal' CHECK (text_size IN ('normal', 'large', 'larger')),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE ai_credentials (
  workspace_id   uuid PRIMARY KEY REFERENCES workspaces (id) ON DELETE CASCADE,
  provider       text NOT NULL CHECK (provider IN ('gemini', 'groq', 'openrouter', 'mistral', 'openai-compatible', 'ollama')),
  model          text NOT NULL,
  base_url       text,
  -- "v1.<iv>.<tag>.<ciphertext>", see apps/api/src/security/vault.ts. NULL for providers that need no key.
  api_key_enc    text,
  key_last4      text,
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CHECK ((api_key_enc IS NULL) = (key_last4 IS NULL))
);
