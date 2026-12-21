import { existsSync } from 'node:fs';
import path from 'node:path';
import helmet, { type FastifyHelmetOptions } from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type pg from 'pg';
import { registerAuth } from './auth/plugin.js';
import type { SetupGate } from './auth/setup-code.js';
import type { Config } from './config.js';
import type { Vault } from './security/vault.js';
import { ApiError } from './errors.js';
import { authRoutes } from './routes/auth.js';
import { dataRoutes } from './routes/data.js';
import { demoRoutes } from './routes/demo.js';
import { registerHealth, systemRoutes } from './routes/system.js';

export interface AppOptions {
  config: Config;
  db: pg.Pool;
  version: string;
  /** First-run protection. Omit it and setup is simply unavailable. */
  setupGate?: SetupGate;
  /** Folder with the built web app. When it exists, the API serves it too (single-container installs). */
  webDistDir?: string;
  /** Encrypts saved API keys. Null means saving a key is not possible (see APP_SECRET / DATA_DIR). */
  vault?: Vault | null;
}

const CODE_FOR_STATUS: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthenticated',
  403: 'forbidden',
  404: 'not_found',
  405: 'method_not_allowed',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  429: 'rate_limited',
};

/**
 * Security headers. The policy is strict: scripts and styles only from the app itself, no framing by other sites.
 * Two directives are tied to HTTPS and are only sent when the app is known to be served that way (PUBLIC_URL is https):
 * "upgrade-insecure-requests" makes browsers load the page's files over https, which breaks an install that is opened
 * over plain http on the home network (the page would stay blank), and HSTS would pin the address to https.
 */
function securityHeaders(config: Pick<Config, 'PUBLIC_URL'>): FastifyHelmetOptions {
  const https = config.PUBLIC_URL?.startsWith('https:') ?? false;
  return {
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'self'"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'", "'wasm-unsafe-eval'"], // the barcode reader runs as WebAssembly
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'], // blob: shows the photo that was just taken
        connectSrc: ["'self'"],
        ...(https ? { upgradeInsecureRequests: [] } : {}),
      },
    },
    strictTransportSecurity: https ? { maxAge: 15_552_000, includeSubDomains: false } : false,
    // Browsers ignore these two on a plain-http address (other than localhost) and print a warning for each,
    // so they are only sent where they can work.
    ...(https ? {} : { crossOriginOpenerPolicy: false, originAgentCluster: false }),
  };
}

export async function buildApp({
  config,
  db,
  version,
  setupGate = { code: null },
  webDistDir,
  vault = null,
}: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: config.LOG_LEVEL },
    trustProxy: config.TRUST_PROXY,
    // Uploads arrive as request bodies; keep a hard ceiling so one request cannot exhaust memory.
    bodyLimit: config.MAX_UPLOAD_MB * 1024 * 1024,
  });

  // One error shape for everything: { error, message, fields? }. Server errors never leak details.
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply
        .code(error.status)
        .send({ error: error.code, message: error.message, ...(error.fields && { fields: error.fields }), ...error.details });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status !== undefined && status >= 400 && status < 500) {
      const friendly: Record<number, string> = {
        413: 'That file is too large. Take the photo again at a lower resolution.',
        415: 'That kind of file is not supported. Use a JPEG or PNG photo.',
        429: 'Too many requests. Please wait a moment and try again.',
      };
      const message = friendly[status] ?? (error as Error).message;
      return reply.code(status).send({ error: CODE_FOR_STATUS[status] ?? 'bad_request', message });
    }
    request.log.error({ err: error }, 'Unhandled error');
    return reply.code(500).send({ error: 'internal_error', message: 'Something went wrong on the server' });
  });

  const base = config.BASE_PATH;
  const apiPrefix = `${base}/api/`;

  // Everything the app serves lives in one scope mounted at BASE_PATH ("" for the root, or a folder such as
  // /demo/invoice-to-stock when the app shares a website with something else).
  await app.register(
    async (scope) => {
      // API answers can be private and change at any time: never let a browser or proxy reuse them.
      // (A route that sets its own Cache-Control, such as the demo's fixed sample pictures, keeps it.)
      scope.addHook('onSend', async (request, reply) => {
        if (request.url.startsWith(apiPrefix) && !reply.hasHeader('cache-control')) reply.header('Cache-Control', 'no-store');
        // The camera is for this app only; everything else the app does not need stays off.
        reply.header('Permissions-Policy', 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()');
      });

      await scope.register(helmet, securityHeaders(config));
      await scope.register(rateLimit, { max: config.RATE_LIMIT_PER_MINUTE, timeWindow: '1 minute' });
      await registerAuth(scope, config, db);

      await scope.register(systemRoutes, { config, db, version });
      await scope.register(authRoutes, { config, db, setupGate });
      await scope.register(demoRoutes, { config, db });
      await scope.register(dataRoutes, { db, config, vault });

      if (webDistDir && existsSync(path.join(webDistDir, 'index.html'))) {
        await scope.register(fastifyStatic, {
          root: webDistDir,
          setHeaders(res, filePath) {
            // Vite fingerprints everything under /assets, so it can be cached forever; index.html must not be.
            const fingerprinted = filePath.includes(`${path.sep}assets${path.sep}`);
            res.header('Cache-Control', fingerprinted ? 'public, max-age=31536000, immutable' : 'no-cache');
          },
        });

        // Single-page app: unknown non-API GET requests get index.html and the client router decides.
        scope.setNotFoundHandler((request, reply) => {
          if (request.method === 'GET' && !request.url.startsWith(apiPrefix)) {
            return reply.sendFile('index.html');
          }
          return reply.code(404).send({ error: 'not_found', message: 'Route not found' });
        });
      } else {
        scope.setNotFoundHandler((_request, reply) =>
          reply.code(404).send({ error: 'not_found', message: 'Route not found' }),
        );
      }
    },
    { prefix: base },
  );

  if (base) {
    // The page's links are relative, so it must be opened as "/demo/x/" and never as "/demo/x".
    app.get(base, (request, reply) => {
      const query = request.url.includes('?') ? request.url.slice(request.url.indexOf('?')) : '';
      return reply.redirect(`${base}/${query}`);
    });
    // Platforms and Docker check /api/health without knowing the folder the app lives in.
    registerHealth(app, { db, version });
    app.setNotFoundHandler((_request, reply) =>
      reply.code(404).send({ error: 'not_found', message: 'Route not found' }),
    );
  }

  return app;
}
