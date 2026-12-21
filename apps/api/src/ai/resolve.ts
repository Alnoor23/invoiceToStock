import { AI_PROVIDER_INFO, type AiProvider } from '@invoice-to-stock/shared';
import type { Config } from '../config.js';
import type { Queryable } from '../db.js';
import { VaultError, type Vault } from '../security/vault.js';
import { createAiClient } from './index.js';
import type { AiClient, AiSettings } from './types.js';

interface CredentialRow {
  provider: Exclude<AiProvider, 'none'>;
  model: string;
  base_url: string | null;
  api_key_enc: string | null;
}

/** The vault context that ties a sealed key to its row. */
export const keyContext = (workspaceId: string, provider: string): string => `ai-key:${workspaceId}:${provider}`;

/**
 * The AI setup this workspace should use: what its owner saved in Settings, otherwise what the server's
 * environment says (AI_PROVIDER and friends), otherwise nothing.
 * Throws VaultError when a saved key can no longer be decrypted.
 */
export async function resolveAiSettings(
  db: Queryable,
  config: Config,
  vault: Vault | null,
  workspaceId: string,
): Promise<AiSettings | null> {
  const { rows } = await db.query<CredentialRow>(
    'SELECT provider, model, base_url, api_key_enc FROM ai_credentials WHERE workspace_id = $1',
    [workspaceId],
  );
  const saved = rows[0];
  if (saved) {
    let apiKey: string | null = null;
    if (saved.api_key_enc) {
      if (!vault) throw new VaultError('Saved keys cannot be read: the server has no secret key (set APP_SECRET or make DATA_DIR writable).');
      apiKey = vault.open(saved.api_key_enc, keyContext(workspaceId, saved.provider));
    }
    return { provider: saved.provider, model: saved.model, baseUrl: saved.base_url, apiKey };
  }

  if (config.AI_PROVIDER !== 'none' && config.AI_MODEL) {
    return {
      provider: config.AI_PROVIDER,
      model: config.AI_MODEL,
      baseUrl: config.AI_BASE_URL ?? AI_PROVIDER_INFO[config.AI_PROVIDER].baseUrl,
      apiKey: config.AI_API_KEY ?? null,
    };
  }
  return null;
}

/** A ready-to-use client for this workspace, or null when no AI is set up. */
export async function aiClientFor(
  db: Queryable,
  config: Config,
  vault: Vault | null,
  workspaceId: string,
): Promise<AiClient | null> {
  const settings = await resolveAiSettings(db, config, vault, workspaceId);
  return settings ? createAiClient(settings) : null;
}
