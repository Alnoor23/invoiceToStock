import type pg from 'pg';
import type { Config } from '../config.js';
import type { Vault } from '../security/vault.js';
import { createReplayClient } from '../samples/replay.js';
import { aiClientFor } from './resolve.js';
import type { AiClient } from './types.js';

/**
 * The AI a request should use, or why there is none. A demo sandbox never calls a model: it replays the saved readings
 * of its sample invoices. A saved key that cannot be opened (the server's secret changed) reads as a setup problem.
 */
export async function aiFor(
  db: pg.Pool,
  config: Config,
  vault: Vault | null,
  workspace: { id: string; kind: 'standard' | 'demo' },
): Promise<{ client: AiClient | null; problem: string | null }> {
  // A demo sandbox never calls a model: it replays the saved readings of its sample invoices.
  if (workspace.kind === 'demo') return { client: createReplayClient(), problem: null };
  const workspaceId = workspace.id;
  try {
    return { client: await aiClientFor(db, config, vault, workspaceId), problem: null };
  } catch (error) {
    // A saved key that cannot be opened (the server's secret changed) should read as a setup problem, not a crash.
    return { client: null, problem: error instanceof Error ? error.message : 'The saved AI key could not be used.' };
  }
}
