import type { FastifyInstance } from 'fastify';
import type { HealthResponse, PublicConfig } from '@invoice-to-stock/shared';
import type { Config } from '../config.js';
import { isDatabaseUp, type Database } from '../db.js';

interface SystemRouteOptions {
  config: Config;
  db: Pick<Database, 'query'>;
  version: string;
}

/**
 * The health check. Platforms and Docker ask for it, and it must never be rate limited. It is also registered at
 * the root when the app lives in a folder, so those checks keep working without knowing the folder.
 */
export function registerHealth(app: FastifyInstance, { db, version }: Pick<SystemRouteOptions, 'db' | 'version'>) {
  app.get('/api/health', { config: { rateLimit: false } }, async (_request, reply) => {
    const databaseUp = await isDatabaseUp(db);
    const body: HealthResponse = {
      status: databaseUp ? 'ok' : 'degraded',
      version,
      database: databaseUp ? 'up' : 'down',
      uptimeSeconds: Math.round(process.uptime()),
    };
    return reply.code(databaseUp ? 200 : 503).send(body);
  });
}

/** Health and public configuration endpoints. */
export async function systemRoutes(app: FastifyInstance, { config, db, version }: SystemRouteOptions) {
  registerHealth(app, { db, version });

  app.get('/api/config', async (): Promise<PublicConfig> => ({
    demoMode: config.DEMO_MODE,
    countryPack: config.COUNTRY_PACK,
    ai: {
      configured: config.AI_PROVIDER !== 'none',
      provider: config.AI_PROVIDER,
    },
    limits: { maxUploadMb: config.MAX_UPLOAD_MB },
  }));
}
