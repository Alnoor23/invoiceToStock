import type { Queryable } from './db.js';

export interface AuditActor {
  workspaceId: string;
  /** Who did it: the user's email, "demo", or "system". */
  actor: string;
}

/**
 * Record who changed what. Call it inside the same transaction as the change when there is one,
 * so the log and the data can never disagree. `details` must never contain passwords or tokens.
 */
export async function audit(
  db: Queryable,
  who: AuditActor,
  action: string,
  entity: string,
  entityId: string | null,
  details: Record<string, unknown> = {},
): Promise<void> {
  await db.query(
    `INSERT INTO audit_log (workspace_id, actor, action, entity, entity_id, details)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [who.workspaceId, who.actor, action, entity, entityId, JSON.stringify(details)],
  );
}
