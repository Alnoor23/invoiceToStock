import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import {
  DEFAULT_APPEARANCE,
  changePasswordRequestSchema,
  loginRequestSchema,
  setupRequestSchema,
  type Appearance,
  type SessionState,
} from '@invoice-to-stock/shared';
import { audit } from '../audit.js';
import { addDays, clearSessionCookie, requireOwner, setSessionCookie } from '../auth/plugin.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { createSession, deleteSession, deleteUserSessions, type AuthContext } from '../auth/sessions.js';
import { setupCodeMatches, type SetupGate } from '../auth/setup-code.js';
import type { Config } from '../config.js';
import { ensureDefaultWorkspace, ownerExists, withTransaction } from '../db.js';
import { ApiError, notFound, parse } from '../errors.js';

interface AuthRouteOptions {
  config: Config;
  db: pg.Pool;
  setupGate: SetupGate;
}

/** Arbitrary constant: serialises concurrent first-run setups. */
const SETUP_LOCK_ID = 727_412_002;

export function authenticatedState(auth: AuthContext): SessionState {
  return {
    state: 'authenticated',
    user: { id: auth.userId, email: auth.email, role: auth.role },
    workspace: {
      id: auth.workspace.id,
      name: auth.workspace.name,
      kind: auth.workspace.kind,
      expiresAt: auth.workspace.expiresAt?.toISOString() ?? null,
      appearance: auth.workspace.appearance,
    },
  };
}

export async function authRoutes(app: FastifyInstance, { config, db, setupGate }: AuthRouteOptions) {
  const sessionExpiry = () => addDays(new Date(), config.SESSION_TTL_DAYS);

  /** Which screen should the web app show? */
  app.get('/api/session', async (request): Promise<SessionState> => {
    if (request.auth) return authenticatedState(request.auth);
    if (config.DEMO_MODE) return { state: 'demo_available' };
    if (setupGate.code !== null && !(await ownerExists(db))) return { state: 'setup_required' };
    return { state: 'login_required' };
  });

  app.post(
    '/api/setup',
    { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (config.DEMO_MODE) throw notFound();
      const body = parse(setupRequestSchema, request.body);

      if (await ownerExists(db)) {
        throw new ApiError(409, 'already_set_up', 'This installation is already set up. Sign in instead.');
      }
      if (!setupCodeMatches(setupGate.code, body.setupCode)) {
        throw new ApiError(403, 'invalid_setup_code', 'That setup code is not correct', {
          setupCode: 'Incorrect. Look for it in the server log.',
        });
      }

      // Hash outside the transaction: it is slow and must not hold the lock.
      const passwordHash = await hashPassword(body.password);

      const { auth, token, expiresAt } = await withTransaction(db, async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock($1)', [SETUP_LOCK_ID]);
        // Re-check under the lock: two simultaneous setups must not both succeed.
        if (await ownerExists(tx)) {
          throw new ApiError(409, 'already_set_up', 'This installation is already set up. Sign in instead.');
        }
        const workspaceId = await ensureDefaultWorkspace(tx, config.COUNTRY_PACK);
        await tx.query('UPDATE workspaces SET name = $2 WHERE id = $1', [workspaceId, body.shopName]);
        const created = await tx.query<{ id: string }>(
          `INSERT INTO users (workspace_id, email, password_hash, role)
           VALUES ($1, $2, $3, 'owner') RETURNING id`,
          [workspaceId, body.email, passwordHash],
        );
        const userId = created.rows[0]!.id;
        await audit(tx, { workspaceId, actor: body.email }, 'setup.completed', 'workspace', workspaceId);
        const expires = sessionExpiry();
        const sessionToken = await createSession(tx, userId, expires);
        const context: AuthContext = {
          userId,
          email: body.email,
          role: 'owner',
          tokenHash: '',
          workspace: {
            id: workspaceId,
            name: body.shopName,
            kind: 'standard',
            expiresAt: null,
            appearance: DEFAULT_APPEARANCE,
          },
        };
        return { auth: context, token: sessionToken, expiresAt: expires };
      });

      setupGate.code = null; // the code works exactly once
      setSessionCookie(reply, request, config, token, expiresAt);
      return reply.code(201).send(authenticatedState(auth));
    },
  );

  app.post(
    '/api/auth/login',
    { config: { rateLimit: { max: config.LOGIN_RATE_LIMIT_PER_MINUTE, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (config.DEMO_MODE) throw notFound();
      const body = parse(loginRequestSchema, request.body);

      const { rows } = await db.query<{
        id: string;
        email: string;
        password_hash: string;
        workspace_id: string;
        workspace_name: string;
        accent: Appearance['accent'] | null;
        theme: Appearance['theme'] | null;
        text_size: Appearance['textSize'] | null;
      }>(
        `SELECT u.id, u.email, u.password_hash, w.id AS workspace_id, w.name AS workspace_name,
                ws.accent, ws.theme, ws.text_size
           FROM users u
           JOIN workspaces w ON w.id = u.workspace_id
      LEFT JOIN workspace_settings ws ON ws.workspace_id = w.id
          WHERE lower(u.email) = $1 AND u.role = 'owner'`,
        [body.email],
      );
      const user = rows[0];

      // Runs a full hash check even for unknown emails, so timing does not reveal which emails exist.
      const valid = await verifyPassword(body.password, user?.password_hash ?? null);
      if (!user || !valid) {
        request.log.warn({ ip: request.ip }, 'Failed sign-in attempt');
        throw new ApiError(401, 'invalid_credentials', 'Incorrect email or password');
      }

      const expiresAt = sessionExpiry();
      const token = await createSession(db, user.id, expiresAt);
      await audit(db, { workspaceId: user.workspace_id, actor: user.email }, 'auth.login', 'user', user.id);
      setSessionCookie(reply, request, config, token, expiresAt);
      return authenticatedState({
        userId: user.id,
        email: user.email,
        role: 'owner',
        tokenHash: '',
        workspace: {
          id: user.workspace_id,
          name: user.workspace_name,
          kind: 'standard',
          expiresAt: null,
          appearance: {
            accent: user.accent ?? DEFAULT_APPEARANCE.accent,
            theme: user.theme ?? DEFAULT_APPEARANCE.theme,
            textSize: user.text_size ?? DEFAULT_APPEARANCE.textSize,
          },
        },
      });
    },
  );

  app.post('/api/auth/logout', async (request, reply) => {
    if (request.auth?.role === 'demo') {
      // A demo visitor leaving takes their sandbox with them, which frees the space for someone else.
      await db.query(`DELETE FROM workspaces WHERE id = $1 AND kind = 'demo'`, [request.auth.workspace.id]);
    } else if (request.auth) {
      await deleteSession(db, request.auth.tokenHash);
    }
    clearSessionCookie(reply, config);
    return reply.code(204).send();
  });

  app.post(
    '/api/auth/change-password',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const auth = requireOwner(request);
      const body = parse(changePasswordRequestSchema, request.body);

      const { rows } = await db.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [
        auth.userId,
      ]);
      const valid = await verifyPassword(body.currentPassword, rows[0]?.password_hash ?? null);
      if (!valid) {
        throw new ApiError(400, 'validation_error', 'Some fields need attention', {
          currentPassword: 'Incorrect password',
        });
      }

      const passwordHash = await hashPassword(body.newPassword);
      await withTransaction(db, async (tx) => {
        await tx.query('UPDATE users SET password_hash = $2 WHERE id = $1', [auth.userId, passwordHash]);
        // Anyone else signed in with the old password is signed out; this session stays.
        await deleteUserSessions(tx, auth.userId, auth.tokenHash);
        await audit(tx, { workspaceId: auth.workspace.id, actor: auth.email ?? 'owner' }, 'auth.password_changed', 'user', auth.userId);
      });
      return reply.code(204).send();
    },
  );
}
