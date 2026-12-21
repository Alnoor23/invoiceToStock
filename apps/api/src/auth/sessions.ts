import { createHash, randomBytes } from 'node:crypto';
import { DEFAULT_APPEARANCE, type Appearance } from '@invoice-to-stock/shared';
import type { Queryable } from '../db.js';

export interface AuthContext {
  userId: string;
  email: string | null;
  role: 'owner' | 'demo';
  workspace: {
    id: string;
    name: string;
    kind: 'standard' | 'demo';
    /** When a demo sandbox is deleted; null for a normal workspace. */
    expiresAt: Date | null;
    /** Look and feel chosen in Settings (or the defaults). */
    appearance: Appearance;
  };
  /** Hash of the cookie token, which is the session's primary key. */
  tokenHash: string;
}

/** The cookie holds a random token; the database holds only its SHA-256 hash. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export async function createSession(db: Queryable, userId: string, expiresAt: Date): Promise<string> {
  const token = newToken();
  await db.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
    hashToken(token),
    userId,
    expiresAt,
  ]);
  return token;
}

interface SessionRow {
  token_hash: string;
  last_seen_at: Date;
  session_expires_at: Date;
  user_id: string;
  email: string | null;
  role: 'owner' | 'demo';
  workspace_id: string;
  workspace_name: string;
  workspace_kind: 'standard' | 'demo';
  workspace_expires_at: Date | null;
  accent: Appearance['accent'] | null;
  theme: Appearance['theme'] | null;
  text_size: Appearance['textSize'] | null;
}

export interface FoundSession {
  auth: AuthContext;
  lastSeenAt: Date;
  expiresAt: Date;
}

/** Look up a live session. Expired sessions and sessions of expired demo sandboxes are not found. */
export async function findSession(db: Queryable, token: string): Promise<FoundSession | null> {
  const { rows } = await db.query<SessionRow>(
    `SELECT s.token_hash, s.last_seen_at, s.expires_at AS session_expires_at,
            u.id AS user_id, u.email, u.role,
            w.id AS workspace_id, w.name AS workspace_name, w.kind AS workspace_kind,
            w.expires_at AS workspace_expires_at,
            ws.accent, ws.theme, ws.text_size
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN workspaces w ON w.id = u.workspace_id
  LEFT JOIN workspace_settings ws ON ws.workspace_id = w.id
      WHERE s.token_hash = $1
        AND s.expires_at > now()
        AND (w.expires_at IS NULL OR w.expires_at > now())`,
    [hashToken(token)],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    lastSeenAt: row.last_seen_at,
    expiresAt: row.session_expires_at,
    auth: {
      userId: row.user_id,
      email: row.email,
      role: row.role,
      tokenHash: row.token_hash,
      workspace: {
        id: row.workspace_id,
        name: row.workspace_name,
        kind: row.workspace_kind,
        expiresAt: row.workspace_expires_at,
        appearance: {
          accent: row.accent ?? DEFAULT_APPEARANCE.accent,
          theme: row.theme ?? DEFAULT_APPEARANCE.theme,
          textSize: row.text_size ?? DEFAULT_APPEARANCE.textSize,
        },
      },
    },
  };
}

export async function extendSession(db: Queryable, tokenHash: string, expiresAt: Date): Promise<void> {
  await db.query('UPDATE sessions SET last_seen_at = now(), expires_at = $2 WHERE token_hash = $1', [
    tokenHash,
    expiresAt,
  ]);
}

export async function deleteSession(db: Queryable, tokenHash: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
}

/** Sign a user out everywhere, optionally keeping one session (the one making the request). */
export async function deleteUserSessions(db: Queryable, userId: string, exceptTokenHash?: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE user_id = $1 AND ($2::text IS NULL OR token_hash <> $2)', [
    userId,
    exceptTokenHash ?? null,
  ]);
}

export async function deleteExpiredSessions(db: Queryable): Promise<number> {
  const result = await db.query('DELETE FROM sessions WHERE expires_at < now()');
  return result.rowCount ?? 0;
}
