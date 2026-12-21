import cookie from '@fastify/cookie';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type pg from 'pg';
import type { Config } from '../config.js';
import { ApiError, forbidden, unauthenticated } from '../errors.js';
import { extendSession, findSession, type AuthContext } from './sessions.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in user, or null. Set by the session hook for every /api request. */
    auth: AuthContext | null;
  }
}

export const SESSION_COOKIE = 'its_session';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const HOUR_MS = 60 * 60 * 1000;

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * HOUR_MS);
}

/**
 * Cookie settings: HttpOnly (scripts cannot read it), SameSite=Lax (not sent on cross-site POSTs),
 * and Secure whenever the visitor is on HTTPS (directly, via a trusted proxy, or per PUBLIC_URL).
 */
export function setSessionCookie(
  reply: FastifyReply,
  request: FastifyRequest,
  config: Pick<Config, 'PUBLIC_URL' | 'BASE_PATH'>,
  token: string,
  expires: Date,
): void {
  const secure = request.protocol === 'https' || (config.PUBLIC_URL?.startsWith('https:') ?? false);
  reply.setCookie(SESSION_COOKIE, token, { path: cookiePath(config), httpOnly: true, sameSite: 'lax', secure, expires });
}

/**
 * The cookie is only sent to the folder the app lives in. That matters when the demo shares a website with
 * something else (alnoor.bladd.dev/demo/...): the rest of the site never receives the demo's sign-in.
 */
const cookiePath = (config: Pick<Config, 'BASE_PATH'>): string => config.BASE_PATH || '/';

export function clearSessionCookie(reply: FastifyReply, config: Pick<Config, 'BASE_PATH'>): void {
  reply.clearCookie(SESSION_COOKIE, { path: cookiePath(config) });
}

/** The signed-in user, or a 401. */
export function requireAuth(request: FastifyRequest): AuthContext {
  if (!request.auth) throw unauthenticated();
  return request.auth;
}

/** The signed-in owner, or a 401/403. Demo visitors are signed in but are not owners. */
export function requireOwner(request: FastifyRequest): AuthContext {
  const auth = requireAuth(request);
  if (auth.role !== 'owner') throw forbidden('Demo accounts cannot do this');
  return auth;
}

/**
 * Cross-site request forgery defence for state-changing requests. Browsers always send an Origin
 * header on cross-site POST/PUT/PATCH/DELETE, so a request from another site is recognised and refused.
 * Requests without Origin (curl, scripts) cannot be forged by a victim's browser and are allowed.
 */
function assertSameOrigin(request: FastifyRequest, publicOrigin: string | null): void {
  const blocked = () => new ApiError(403, 'bad_origin', 'Request blocked: it did not come from this site');

  if (request.headers['sec-fetch-site'] === 'cross-site') throw blocked();

  const origin = request.headers.origin;
  if (origin === undefined) return;

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    throw blocked(); // includes the literal "null" origin
  }
  const allowed = publicOrigin !== null ? parsed.origin === publicOrigin : parsed.host === request.host;
  if (!allowed) throw blocked();
}

/**
 * Adds cookie handling, the CSRF check and session lookup to the whole app.
 * (Registered directly on the root instance so the hooks apply to every route.)
 */
export async function registerAuth(app: FastifyInstance, config: Config, db: pg.Pool): Promise<void> {
  await app.register(cookie);
  app.decorateRequest('auth', null);

  const publicOrigin = config.PUBLIC_URL ? new URL(config.PUBLIC_URL).origin : null;

  const apiPrefix = `${config.BASE_PATH}/api/`;

  app.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith(apiPrefix)) return;

    if (!SAFE_METHODS.has(request.method)) assertSameOrigin(request, publicOrigin);

    const token = request.cookies[SESSION_COOKIE];
    if (!token) return;

    const found = await findSession(db, token);
    if (!found) {
      clearSessionCookie(reply, config); // stale or expired: stop sending it
      return;
    }
    request.auth = found.auth;

    // Keep people who use the app signed in: push the expiry out, but write at most once an hour.
    if (found.auth.role === 'owner' && Date.now() - found.lastSeenAt.getTime() > HOUR_MS) {
      const expiresAt = addDays(new Date(), config.SESSION_TTL_DAYS);
      await extendSession(db, found.auth.tokenHash, expiresAt);
      setSessionCookie(reply, request, config, token, expiresAt);
    }
  });
}
