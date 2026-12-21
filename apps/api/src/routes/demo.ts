import type { FastifyInstance } from 'fastify';
import { DEFAULT_APPEARANCE } from '@invoice-to-stock/shared';
import type pg from 'pg';
import { audit } from '../audit.js';
import { setSessionCookie } from '../auth/plugin.js';
import { createSession, type AuthContext } from '../auth/sessions.js';
import type { Config } from '../config.js';
import { deleteExpiredDemoWorkspaces, withTransaction } from '../db.js';
import { seedDemoShop } from '../demo/seed.js';
import { ApiError, notFound } from '../errors.js';
import { authenticatedState } from './auth.js';

/** Arbitrary constant: makes "count the sandboxes, then add one" atomic. */
const DEMO_LOCK_ID = 727_412_003;
export const DEMO_SHOP_NAME = 'Mercearia do Bairro (demo)';

interface DemoRouteOptions {
  config: Config;
  db: pg.Pool;
}

export async function demoRoutes(app: FastifyInstance, { config, db }: DemoRouteOptions) {
  app.post(
    '/api/demo/start',
    // Each sandbox costs a few hundred rows, so starting them is limited per visitor address.
    { config: { rateLimit: { max: config.DEMO_STARTS_PER_HOUR, timeWindow: '1 hour' } } },
    async (request, reply) => {
      if (!config.DEMO_MODE) throw notFound();
      // Someone who already has a live sandbox keeps it instead of creating a second one.
      if (request.auth) return authenticatedState(request.auth);

      const expiresAt = new Date(Date.now() + config.DEMO_TTL_MINUTES * 60_000);

      const { token, auth } = await withTransaction(db, async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock($1)', [DEMO_LOCK_ID]);
        // Expired sandboxes should not count against the limit just because the clean-up timer has not run yet.
        await deleteExpiredDemoWorkspaces(tx);
        const { rows } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM workspaces WHERE kind = 'demo'`);
        if ((rows[0]?.n ?? 0) >= config.DEMO_MAX_WORKSPACES) {
          throw new ApiError(
            503,
            'demo_full',
            'The demo is busy right now. Please try again in a few minutes.',
          );
        }

        const workspace = await tx.query<{ id: string }>(
          `INSERT INTO workspaces (name, kind, country, expires_at) VALUES ($1, 'demo', $2, $3) RETURNING id`,
          [DEMO_SHOP_NAME, config.COUNTRY_PACK.toUpperCase(), expiresAt],
        );
        const workspaceId = workspace.rows[0]!.id;
        const user = await tx.query<{ id: string }>(
          `INSERT INTO users (workspace_id, role) VALUES ($1, 'demo') RETURNING id`,
          [workspaceId],
        );
        const userId = user.rows[0]!.id;

        await seedDemoShop(tx, workspaceId);
        await audit(tx, { workspaceId, actor: 'demo' }, 'demo.started', 'workspace', workspaceId);
        const sessionToken = await createSession(tx, userId, expiresAt);

        const context: AuthContext = {
          userId,
          email: null,
          role: 'demo',
          tokenHash: '',
          workspace: { id: workspaceId, name: DEMO_SHOP_NAME, kind: 'demo', expiresAt, appearance: DEFAULT_APPEARANCE },
        };
        return { token: sessionToken, auth: context };
      });

      setSessionCookie(reply, request, config, token, expiresAt);
      return reply.code(201).send(authenticatedState(auth));
    },
  );
}
