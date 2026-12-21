import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import type { Config } from '../config.js';
import type { Vault } from '../security/vault.js';
import { requireAuth } from '../auth/plugin.js';
import { exportRoutes } from './exports.js';
import { invoiceRoutes } from './invoices.js';
import { insightRoutes } from './insights.js';
import { sampleRoutes } from './samples.js';
import { productRoutes } from './products.js';
import { settingsRoutes } from './settings.js';
import { stockRoutes } from './stock.js';
import { supplierRoutes } from './suppliers.js';

/**
 * Everything that reads or writes a shop's data. The one hook below is the front door: no route in
 * this group can run without a signed-in user, and every query inside takes its workspace from that
 * user's session, never from anything the client sends.
 */
export async function dataRoutes(app: FastifyInstance, options: { db: pg.Pool; config: Config; vault: Vault | null }) {
  app.addHook('onRequest', async (request) => {
    requireAuth(request);
  });

  await app.register(supplierRoutes, options);
  await app.register(productRoutes, options);
  await app.register(stockRoutes, options);
  await app.register(settingsRoutes, options);
  await app.register(exportRoutes, options);
  await app.register(invoiceRoutes, options);
  await app.register(sampleRoutes);
  await app.register(insightRoutes, options);
}
