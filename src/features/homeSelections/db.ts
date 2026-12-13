import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';
import { withCardVariants } from '../products/cardVariants';
import { HIDDEN_CATEGORY_IDS } from '../categories/visibility';
import { readTags } from '../products/tags';
import type { HomeSelectionWrite } from './selections';

/**
 * The home's selections (ticket #313, migration 0074): what the merchant chose
 * for each row, and the products each row lists. The storefront reads them in
 * the catalogue's batch (features/storefront/reads.ts), one statement for the
 * rows and one per row, so the home stays one D1 call.
 */

/** Every stored row, with the category it names and whether a visitor sees it. */
export function homeSelectionRowsStatement(db: D1Database): D1PreparedStatement {
  return db.prepare(
    `SELECT hs.key, hs.tag, hs.category_id, hs.sort, hs.title,
            c.name AS category_name, c.slug AS category_slug,
            CASE WHEN c.id IS NOT NULL AND c.id NOT IN ${HIDDEN_CATEGORY_IDS} THEN 1 ELSE 0 END AS category_visible
       FROM home_selections hs
       LEFT JOIN categories c ON c.id = hs.category_id`,
  );
}

/** The order of a row, applied again outside the card wrapper. */
const SELECTION_ORDER = 'selection_position IS NULL, selection_position, created_at DESC, id DESC';

/**
 * The products of row `key`, as cards read them, `limit` at most. A tag
 * matches the comma-joined column whole (`instr`, so no character of a slug is
 * a wildcard); a category lists its products and its visible sub-categories',
 * as its page does (`productsInCategorySql`), and lists nothing while hidden.
 * The category's order (ticket #239) puts its ranged products first, then the
 * newest; a row without one lists the newest first.
 *
 * Like a category's page, a row sorts what it matches before it keeps its
 * first `limit`: it reads in proportion to the catalogue, a few rows a
 * product, on a page the edge caches (test/integration/theme-data.mjs
 * measures it). A key with no stored row reads nothing: `chosen` is empty.
 */
export function homeSelectionProductsStatement(db: D1Database, key: string, limit: number): D1PreparedStatement {
  const listing = `WITH RECURSIVE chosen AS (
         SELECT tag, category_id, sort FROM home_selections WHERE key = ?1
       ),
       sub(id) AS (
         SELECT c.id FROM categories c JOIN chosen ON c.id = chosen.category_id
          WHERE c.id NOT IN ${HIDDEN_CATEGORY_IDS}
         UNION ALL
         SELECT c.id FROM categories c JOIN sub ON c.parent_id = sub.id WHERE c.hidden = 0
       )
       SELECT p.*,
              CASE WHEN chosen.sort = 'category' THEN
                (SELECT cpp.position FROM category_product_positions cpp
                  WHERE cpp.category_id = chosen.category_id AND cpp.product_id = p.id)
              END AS selection_position
         FROM chosen CROSS JOIN products p
        WHERE p.active = 1
          AND (
            (chosen.tag IS NOT NULL AND instr(',' || COALESCE(p.tags, '') || ',', ',' || chosen.tag || ',') > 0)
            OR (chosen.category_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM product_categories pc
               WHERE pc.product_id = p.id AND pc.category_id IN (SELECT id FROM sub)))
          )
        ORDER BY ${SELECTION_ORDER}
        LIMIT ?2`;
  return db.prepare(withCardVariants(listing, SELECTION_ORDER)).bind(key, limit);
}

/** Every write of one save in one batch: the form is saved whole or not at all. */
export async function saveHomeSelections(db: D1Database, writes: HomeSelectionWrite[]): Promise<void> {
  if (writes.length === 0) return;
  await db.batch(
    writes.map(({ key, choice }) =>
      choice === null
        ? db.prepare('DELETE FROM home_selections WHERE key = ?').bind(key)
        : db
            .prepare(
              `INSERT INTO home_selections (key, tag, category_id, sort, title, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5, datetime('now'))
               ON CONFLICT(key) DO UPDATE SET
                 tag = excluded.tag, category_id = excluded.category_id, sort = excluded.sort,
                 title = excluded.title, updated_at = excluded.updated_at`,
            )
            .bind(key, choice.tag, choice.categoryId, choice.sort, choice.title),
    ),
  );
}

/** The tags the catalogue uses, sorted: what Admin → Textes du thème offers.
 *  The products table is the catalogue, a few hundred rows, read for the admin. */
export async function tagsInUse(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare('SELECT tags FROM products WHERE tags IS NOT NULL')
    .all<{ tags: string | null }>();
  const tags = new Set<string>();
  for (const row of results ?? []) for (const tag of readTags(row.tags)) tags.add(tag);
  return [...tags].sort();
}
