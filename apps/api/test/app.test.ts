import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type pg from 'pg';
import { afterEach, describe, expect, it } from 'vitest';
import { healthResponseSchema, publicConfigSchema } from '@invoice-to-stock/shared';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';

const config = loadConfig({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  AI_PROVIDER: 'gemini',
  AI_MODEL: 'some-model',
  AI_API_KEY: 'super-secret-key',
});

// These tests need no database: a stand-in that answers (or refuses) every query is enough.
const healthyDb = {
  query: async () => ({ rows: [], rowCount: 0, command: '', oid: 0, fields: [] }),
} as unknown as pg.Pool;
const brokenDb = {
  query: async () => {
    throw new Error('connection refused');
  },
} as unknown as pg.Pool;

const apps: Awaited<ReturnType<typeof buildApp>>[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

async function appWith(options: Partial<Parameters<typeof buildApp>[0]> = {}) {
  const app = await buildApp({ config, db: healthyDb, version: '1.2.3', ...options });
  apps.push(app);
  return app;
}

describe('GET /api/health', () => {
  it('reports ok when the database answers', async () => {
    const response = await (await appWith()).inject('/api/health');
    expect(response.statusCode).toBe(200);
    const body = healthResponseSchema.parse(response.json());
    expect(body).toMatchObject({ status: 'ok', database: 'up', version: '1.2.3' });
  });

  it('reports degraded with 503 when the database is down', async () => {
    const response = await (await appWith({ db: brokenDb })).inject('/api/health');
    expect(response.statusCode).toBe(503);
    expect(healthResponseSchema.parse(response.json())).toMatchObject({ status: 'degraded', database: 'down' });
  });
});

describe('GET /api/config', () => {
  it('returns the public configuration without any secret', async () => {
    const response = await (await appWith()).inject('/api/config');
    expect(response.statusCode).toBe(200);
    const body = publicConfigSchema.parse(response.json());
    expect(body.ai).toEqual({ configured: true, provider: 'gemini' });
    expect(response.body).not.toContain('super-secret-key');
    expect(response.body).not.toContain('postgres://');
  });
});

describe('static web app', () => {
  it('serves index.html for unknown client routes but 404 JSON for unknown API routes', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'its-web-'));
    await mkdir(path.join(dir, 'assets'));
    await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>app</title>');
    await writeFile(path.join(dir, 'assets', 'app-abc123.js'), 'console.log(1)');
    const app = await appWith({ webDistDir: dir });

    const page = await app.inject('/invoices/42');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<title>app</title>');
    expect(page.headers['cache-control']).toBe('no-cache');

    const asset = await app.inject('/assets/app-abc123.js');
    expect(asset.statusCode).toBe(200);
    expect(asset.headers['cache-control']).toContain('immutable');

    const missingApi = await app.inject('/api/nope');
    expect(missingApi.statusCode).toBe(404);
    expect(missingApi.json()).toMatchObject({ error: 'not_found' });
  });

  it('answers 404 JSON everywhere when there is no web build', async () => {
    const response = await (await appWith({ webDistDir: '/does/not/exist' })).inject('/');
    expect(response.statusCode).toBe(404);
  });
});

describe('security headers', () => {
  it('sets the helmet defaults', async () => {
    const response = await (await appWith()).inject('/api/config');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['content-security-policy']).toBeDefined();
  });
});
