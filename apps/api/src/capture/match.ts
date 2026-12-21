import type { MatchMethod } from '@invoice-to-stock/shared';
import type { Queryable } from '../db.js';
import { prepareName, similarityPrepared } from './similarity.js';

export interface MatchInput {
  ean: string | null;
  supplierCode: string | null;
  description: string;
}

export interface MatchOutcome {
  productId: string;
  method: MatchMethod;
  /** 1 for exact matches (barcode, learned code); the similarity for name suggestions. */
  confidence: number;
  /** The pack size learned for this supplier code, when there is one. */
  packSize: number | null;
}

/** A name match must be at least this similar, and clearly better than the runner-up, to be suggested. */
export const FUZZY_MIN_SCORE = 0.75;
export const FUZZY_MIN_MARGIN = 0.08;

/**
 * Finds the product for each invoice line, strongest evidence first:
 *   1. the barcode (exact),
 *   2. the supplier's own code, learned from earlier invoices (exact),
 *   3. a similar name (only a suggestion: a person must confirm it before stock changes).
 * Archived products are never matched. Lines with no clear answer get null.
 */
export async function matchLines(
  db: Queryable,
  workspaceId: string,
  supplierId: string | null,
  lines: MatchInput[],
): Promise<(MatchOutcome | null)[]> {
  const result: (MatchOutcome | null)[] = lines.map(() => null);
  if (lines.length === 0) return result;

  const eans = [...new Set(lines.map((l) => l.ean).filter((e): e is string => !!e))];
  const byEan = new Map<string, string>();
  if (eans.length > 0) {
    const { rows } = await db.query<{ id: string; ean: string }>(
      'SELECT id, ean FROM products WHERE workspace_id = $1 AND archived_at IS NULL AND ean = ANY($2::text[])',
      [workspaceId, eans],
    );
    for (const row of rows) byEan.set(row.ean, row.id);
  }

  const codes = [...new Set(lines.map((l) => l.supplierCode).filter((c): c is string => !!c))];
  const byCode = new Map<string, { productId: string; packSize: number }>();
  if (supplierId && codes.length > 0) {
    const { rows } = await db.query<{ supplier_code: string; product_id: string; pack_size: string }>(
      `SELECT a.supplier_code, a.product_id, a.pack_size
         FROM product_aliases a
         JOIN products p ON p.id = a.product_id AND p.archived_at IS NULL
        WHERE a.workspace_id = $1 AND a.supplier_id = $2 AND a.supplier_code = ANY($3::text[])`,
      [workspaceId, supplierId, codes],
    );
    for (const row of rows) byCode.set(row.supplier_code, { productId: row.product_id, packSize: Number(row.pack_size) });
  }

  const needsName: number[] = [];
  lines.forEach((line, i) => {
    const eanHit = line.ean ? byEan.get(line.ean) : undefined;
    if (eanHit) {
      const alias = line.supplierCode ? byCode.get(line.supplierCode) : undefined;
      // A learned pack size still applies when the barcode identifies the same product.
      result[i] = { productId: eanHit, method: 'ean', confidence: 1, packSize: alias?.productId === eanHit ? alias.packSize : null };
      return;
    }
    const aliasHit = line.supplierCode ? byCode.get(line.supplierCode) : undefined;
    if (aliasHit) {
      result[i] = { productId: aliasHit.productId, method: 'supplier_code', confidence: 1, packSize: aliasHit.packSize };
      return;
    }
    needsName.push(i);
  });

  if (needsName.length > 0) {
    const { rows } = await db.query<{ id: string; name: string }>(
      'SELECT id, name FROM products WHERE workspace_id = $1 AND archived_at IS NULL LIMIT 20000',
      [workspaceId],
    );
    const products = rows.map((row) => ({ id: row.id, name: prepareName(row.name) }));
    for (const i of needsName) {
      const wanted = prepareName(lines[i]!.description);
      let best: { id: string; score: number } | null = null;
      let second = 0;
      for (const product of products) {
        const score = similarityPrepared(wanted, product.name);
        if (!best || score > best.score) {
          second = best?.score ?? 0;
          best = { id: product.id, score };
        } else if (score > second) {
          second = score;
        }
      }
      if (best && best.score >= FUZZY_MIN_SCORE && best.score - second >= FUZZY_MIN_MARGIN) {
        result[i] = { productId: best.id, method: 'fuzzy', confidence: Math.round(best.score * 1000) / 1000, packSize: null };
      }
    }
  }
  return result;
}
