import type { FastifyInstance, FastifyRequest } from 'fastify';
import type pg from 'pg';
import {
  AI_PROVIDER_INFO,
  DEFAULT_APPEARANCE,
  aiSettingsUpdateSchema,
  appearanceUpdateSchema,
  shopUpdateSchema,
  type AiProvider,
  type AiTestResult,
  type Settings,
} from '@invoice-to-stock/shared';
import { AiError } from '../ai/index.js';
import { createAiClient } from '../ai/index.js';
import { keyContext, resolveAiSettings } from '../ai/resolve.js';
import { readsTestImage, TEST_IMAGE_PNG } from '../ai/test-image.js';
import { audit } from '../audit.js';
import { requireAuth, requireOwner } from '../auth/plugin.js';
import type { AuthContext } from '../auth/sessions.js';
import type { Config } from '../config.js';
import { detectLanUrls } from '../connection.js';
import { actorOf } from '../data-helpers.js';
import { withTransaction } from '../db.js';
import { ApiError, parse } from '../errors.js';
import { keyLast4, VaultError, type Vault } from '../security/vault.js';

interface SettingsRouteOptions {
  config: Config;
  db: pg.Pool;
  vault: Vault | null;
}

interface CredentialSummary {
  provider: Exclude<AiProvider, 'none'>;
  model: string;
  base_url: string | null;
  has_key: boolean;
  key_last4: string | null;
}

const validationError = (fields: Record<string, string>) =>
  new ApiError(400, 'validation_error', 'Some fields need attention', fields);

/** http(s) only, no embedded password, no query. Returns the cleaned address or null. */
function cleanBaseUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password || url.search || url.hash) return null;
    return url.toString().replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export async function settingsRoutes(app: FastifyInstance, { config, db, vault }: SettingsRouteOptions) {
  async function loadSettings(request: FastifyRequest, auth: AuthContext): Promise<Settings> {
    const [shop, look, creds] = await Promise.all([
      db.query<{ name: string }>('SELECT name FROM workspaces WHERE id = $1', [auth.workspace.id]),
      db.query<{ accent: Settings['appearance']['accent']; theme: Settings['appearance']['theme']; text_size: Settings['appearance']['textSize'] }>(
        'SELECT accent, theme, text_size FROM workspace_settings WHERE workspace_id = $1',
        [auth.workspace.id],
      ),
      db.query<CredentialSummary>(
        `SELECT provider, model, base_url, api_key_enc IS NOT NULL AS has_key, key_last4
           FROM ai_credentials WHERE workspace_id = $1`,
        [auth.workspace.id],
      ),
    ]);
    const appearance = look.rows[0]
      ? { accent: look.rows[0].accent, theme: look.rows[0].theme, textSize: look.rows[0].text_size }
      : DEFAULT_APPEARANCE;

    const saved = creds.rows[0];
    let ai: Settings['ai'];
    if (saved) {
      ai = {
        provider: saved.provider,
        model: saved.model,
        baseUrl: saved.base_url,
        hasKey: saved.has_key,
        keyLast4: saved.key_last4,
        source: 'workspace',
        locked: null,
      };
    } else if (config.AI_PROVIDER !== 'none') {
      ai = {
        provider: config.AI_PROVIDER,
        model: config.AI_MODEL ?? null,
        baseUrl: config.AI_BASE_URL ?? null,
        hasKey: Boolean(config.AI_API_KEY),
        keyLast4: null,
        source: 'server',
        locked: null,
      };
    } else {
      ai = { provider: 'none', model: null, baseUrl: null, hasKey: false, keyLast4: null, source: 'none', locked: null };
    }
    if (auth.role === 'demo') ai.locked = 'demo';

    return {
      shop: { name: shop.rows[0]?.name ?? auth.workspace.name },
      appearance,
      ai,
      connection: {
        lanUrls: detectLanUrls(config),
        secure: request.protocol === 'https' || (config.PUBLIC_URL?.startsWith('https:') ?? false),
      },
    };
  }

  app.get('/api/settings', async (request) => {
    const auth = requireAuth(request);
    return loadSettings(request, auth);
  });

  app.patch('/api/settings/shop', async (request) => {
    const auth = requireAuth(request);
    const body = parse(shopUpdateSchema, request.body);
    await withTransaction(db, async (tx) => {
      await tx.query('UPDATE workspaces SET name = $2 WHERE id = $1', [auth.workspace.id, body.name]);
      await audit(tx, { workspaceId: auth.workspace.id, actor: actorOf(auth) }, 'settings.shop_updated', 'workspace', auth.workspace.id, {
        name: body.name,
      });
    });
    return loadSettings(request, auth);
  });

  app.patch('/api/settings/appearance', async (request) => {
    const auth = requireAuth(request);
    const body = parse(appearanceUpdateSchema, request.body);
    await db.query(
      `INSERT INTO workspace_settings (workspace_id, accent, theme, text_size)
       VALUES ($1, COALESCE($2, 'cobalt'), COALESCE($3, 'system'), COALESCE($4, 'normal'))
       ON CONFLICT (workspace_id) DO UPDATE SET
         accent = COALESCE($2, workspace_settings.accent),
         theme = COALESCE($3, workspace_settings.theme),
         text_size = COALESCE($4, workspace_settings.text_size),
         updated_at = now()`,
      [auth.workspace.id, body.accent ?? null, body.theme ?? null, body.textSize ?? null],
    );
    return loadSettings(request, auth);
  });

  // ---- AI provider ----

  app.put('/api/settings/ai', async (request) => {
    const auth = requireOwner(request);
    const body = parse(aiSettingsUpdateSchema, request.body);
    const actor = { workspaceId: auth.workspace.id, actor: actorOf(auth) };

    if (body.provider === 'none') {
      await withTransaction(db, async (tx) => {
        await tx.query('DELETE FROM ai_credentials WHERE workspace_id = $1', [auth.workspace.id]);
        await audit(tx, actor, 'settings.ai_cleared', 'workspace', auth.workspace.id);
      });
      return loadSettings(request, auth);
    }

    const info = AI_PROVIDER_INFO[body.provider];
    const problems: Record<string, string> = {};

    const model = body.model || info.defaultModel;
    if (!model) problems.model = 'Enter the model name';

    let baseUrl: string | null = null;
    if (info.editableBaseUrl) {
      const wanted = body.baseUrl || info.baseUrl || '';
      baseUrl = wanted ? cleanBaseUrl(wanted) : null;
      if (!baseUrl) problems.baseUrl = 'Enter a full address such as http://localhost:11434/v1';
    }

    const existing = await db.query<{ provider: string; has_key: boolean }>(
      'SELECT provider, api_key_enc IS NOT NULL AS has_key FROM ai_credentials WHERE workspace_id = $1',
      [auth.workspace.id],
    );
    const keepKey = existing.rows[0]?.provider === body.provider && existing.rows[0].has_key;

    let sealed: string | null = null;
    let last4: string | null = null;
    if (body.apiKey) {
      if (/\s/.test(body.apiKey) || body.apiKey.length < 8) {
        problems.apiKey = 'That does not look like an API key. Copy the whole key, without spaces.';
      } else if (!vault) {
        throw new ApiError(
          503,
          'vault_unavailable',
          'Saving a key needs a secret on the server. Set APP_SECRET, or make the DATA_DIR folder writable, then restart.',
        );
      } else {
        sealed = vault.seal(body.apiKey, keyContext(auth.workspace.id, body.provider));
        last4 = keyLast4(body.apiKey);
      }
    } else if (info.needsKey && !keepKey) {
      problems.apiKey = 'Paste your API key';
    }
    if (Object.keys(problems).length > 0) throw validationError(problems);

    await withTransaction(db, async (tx) => {
      // Keeping the saved key means leaving the encrypted columns as they are.
      await tx.query(
        `INSERT INTO ai_credentials (workspace_id, provider, model, base_url, api_key_enc, key_last4)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (workspace_id) DO UPDATE SET
           provider = EXCLUDED.provider,
           model = EXCLUDED.model,
           base_url = EXCLUDED.base_url,
           api_key_enc = CASE WHEN $7::boolean THEN ai_credentials.api_key_enc ELSE EXCLUDED.api_key_enc END,
           key_last4 = CASE WHEN $7::boolean THEN ai_credentials.key_last4 ELSE EXCLUDED.key_last4 END,
           updated_at = now()`,
        [auth.workspace.id, body.provider, model, baseUrl, sealed, last4, sealed === null && keepKey],
      );
      await audit(tx, actor, 'settings.ai_saved', 'workspace', auth.workspace.id, {
        provider: body.provider,
        model,
        keyChanged: sealed !== null,
      });
    });
    return loadSettings(request, auth);
  });

  app.delete('/api/settings/ai', async (request, reply) => {
    const auth = requireOwner(request);
    await withTransaction(db, async (tx) => {
      await tx.query('DELETE FROM ai_credentials WHERE workspace_id = $1', [auth.workspace.id]);
      await audit(tx, { workspaceId: auth.workspace.id, actor: actorOf(auth) }, 'settings.ai_cleared', 'workspace', auth.workspace.id);
    });
    return reply.code(204).send();
  });

  /** Tries the saved setup on a tiny picture. A provider problem is an expected answer, not a server error. */
  app.post('/api/settings/ai/test', { config: { rateLimit: { max: config.AI_RATE_LIMIT_PER_MINUTE, timeWindow: '1 minute' } } }, async (request): Promise<AiTestResult> => {
    const auth = requireOwner(request);
    const started = Date.now();
    const elapsed = () => Date.now() - started;

    let settings;
    try {
      settings = await resolveAiSettings(db, config, vault, auth.workspace.id);
    } catch (error) {
      if (error instanceof VaultError) return { ok: false, vision: false, latencyMs: elapsed(), message: error.message };
      throw error;
    }
    if (!settings) {
      throw new ApiError(400, 'ai_not_configured', 'Choose a provider and save it first');
    }

    try {
      const answer = await createAiClient(settings).generate({
        prompt: 'What number is shown in the picture? Answer with just the number.',
        images: [{ mime: 'image/png', data: TEST_IMAGE_PNG }],
        maxOutputTokens: 30,
      });
      const vision = readsTestImage(answer);
      return {
        ok: true,
        vision,
        latencyMs: elapsed(),
        message: vision
          ? 'Connected. The model can read images.'
          : 'Connected, but the model could not read the test picture. Choose a model that accepts images.',
      };
    } catch (error) {
      if (error instanceof AiError) return { ok: false, vision: false, latencyMs: elapsed(), message: error.message };
      throw error;
    }
  });
}
