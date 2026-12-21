import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthContext } from './auth/sessions.js';
import type { Queryable } from './db.js';
import { DEMO_LIMITS, type DemoLimitedEntity } from './demo/limits.js';
import { ApiError, notFound } from './errors.js';

/** Who to record in the audit log: the owner's email, or "demo" for a sandbox visitor. */
export const actorOf = (auth: AuthContext): string => auth.email ?? 'demo';

const uuid = z.uuid();

/** The `:id` of a route. Anything that is not a UUID cannot exist, so it is a plain 404, not a database error. */
export function idParam(request: FastifyRequest): string {
  const id = (request.params as { id?: unknown }).id;
  const parsed = uuid.safeParse(id);
  if (!parsed.success) throw notFound();
  return parsed.data;
}

// ---- Search ----

/** Escape the characters that mean something inside a LIKE pattern, so "50%" searches for 50%. */
export const escapeLike = (value: string): string => value.replace(/[\\%_]/g, '\\$&');

const ACCENT_PAIRS: [string, string][] = [
  ...'áàâãä'.split('').map((c): [string, string] => [c, 'a']),
  ...'éèêë'.split('').map((c): [string, string] => [c, 'e']),
  ...'íìîï'.split('').map((c): [string, string] => [c, 'i']),
  ...'óòôõö'.split('').map((c): [string, string] => [c, 'o']),
  ...'úùûü'.split('').map((c): [string, string] => [c, 'u']),
  ['ç', 'c'],
  ['ñ', 'n'],
];
const ACCENTS_FROM = ACCENT_PAIRS.map(([from]) => from).join('');
const ACCENTS_TO = ACCENT_PAIRS.map(([, to]) => to).join('');

/**
 * SQL that lower-cases and strips Portuguese/Spanish accents, so "pao" finds "Pão".
 * Done with plain translate() rather than the unaccent extension, which needs extra database privileges.
 */
const fold = (expression: string): string =>
  `translate(lower(${expression}), '${ACCENTS_FROM}', '${ACCENTS_TO}')`;

// `lower` first is not enough for capitals such as "Á" in a database with a simple locale, so map those too.
const foldAll = (expression: string): string =>
  fold(`translate(${expression}, '${ACCENTS_FROM.toUpperCase()}', '${ACCENTS_TO.toUpperCase()}')`);

/**
 * `(column1 matches OR column2 matches)` for a search box. The caller pushes
 * `escapeLike(search)` into its parameter list and passes that parameter's position.
 */
export function searchClause(columns: string[], paramPosition: number): string {
  const pattern = `'%' || ${foldAll(`$${paramPosition}::text`)} || '%'`;
  return `(${columns.map((column) => `${foldAll(column)} LIKE ${pattern} ESCAPE '\\'`).join(' OR ')})`;
}

// ---- Demo limits ----

const DEMO_TABLES: Record<DemoLimitedEntity, { table: string; label: string }> = {
  products: { table: 'products', label: 'products' },
  suppliers: { table: 'suppliers', label: 'suppliers' },
  movements: { table: 'stock_movements', label: 'stock movements' },
  invoices: { table: 'invoices', label: 'invoices' },
  invoiceFiles: { table: 'invoice_files', label: 'invoice pictures' },
};

/**
 * In a demo sandbox, refuse to grow past the sandbox ceiling. Real workspaces have no limits.
 * Call inside the transaction that does the insert; the lock keeps two simultaneous requests from
 * both squeezing under the limit.
 */
export async function assertDemoRoom(
  tx: Queryable,
  auth: AuthContext,
  entity: DemoLimitedEntity,
  adding = 1,
): Promise<void> {
  if (auth.workspace.kind !== 'demo') return;
  await tx.query('SELECT 1 FROM workspaces WHERE id = $1 FOR NO KEY UPDATE', [auth.workspace.id]);
  const { table, label } = DEMO_TABLES[entity];
  const { rows } = await tx.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE workspace_id = $1`, [
    auth.workspace.id,
  ]);
  if ((rows[0]?.n ?? 0) + adding > DEMO_LIMITS[entity]) {
    throw new ApiError(
      409,
      'demo_limit',
      `The demo sandbox is limited to ${DEMO_LIMITS[entity]} ${label}. Host your own copy to remove the limit.`,
    );
  }
}

// ---- Updates ----

/** Builds `SET a = $2, b = $3` for a PATCH from only the fields that were sent. */
export class UpdateBuilder {
  private readonly parts: string[] = [];
  readonly params: unknown[];

  constructor(initialParams: unknown[]) {
    this.params = [...initialParams];
  }

  /** Set a column to a value. */
  set(column: string, value: unknown): void {
    this.params.push(value);
    this.parts.push(`${column} = $${this.params.length}`);
  }

  /** Set a column to a raw SQL expression that may reference one new parameter as `$?`. */
  setExpression(column: string, expression: string, value: unknown): void {
    this.params.push(value);
    this.parts.push(`${column} = ${expression.replace('$?', `$${this.params.length}`)}`);
  }

  get sql(): string {
    return this.parts.join(', ');
  }
}
