import type { Product } from './db';
import { priceHistoryColumn } from './sale.ts';

/**
 * The variants a product card shows — a swatch per fabric, "5 tissus", the
 * photo that follows the swatch (ticket #161).
 *
 * Read IN the listing statement, never after it. A listing page is one D1 call
 * (features/storefront/reads.ts says why: every call costs CPU of its own), and
 * the variants cannot be a second statement in that batch, because a batch
 * cannot feed the page's ids to the next statement. A per-card read is out of
 * the question: D1 bills the rows it scans.
 *
 * So the listing is wrapped. Its own SQL becomes a subquery — `page` — and a
 * correlated subquery aggregates each row's active variants into one JSON
 * column. Measured on Miniflare with 500 products and 1 000 variants
 * (2026-11-03, `meta.rows_read`): the newest-first page of 24 reads 24 rows
 * bare and 95 wrapped; a price-sorted page, which already sorts the whole
 * table, 1 000 bare and 1 072 wrapped. The variants cost what they are, about
 * three rows per card, whatever the sort. The alternatives measured worse: the
 * subquery written in the listing's own column list is evaluated for every row
 * the sort sees (2 499), and a second statement re-running the listing to find
 * its ids scans the table twice (1 096).
 */

/** One active variant as a card needs it, decoded from `card_variants`. */
export interface CardVariantRow {
  id: number;
  label: string;
  price_cents: number;
  stock: number;
  position: number;
  /** The variant's own gallery image, when it names one of its product's. */
  image_key: string | null;
  image_alt: string | null;
  /** Its own net quantity (ticket #310); null pair = the product's. */
  net_quantity: number | null;
  net_unit: string | null;
  /** Its values (ADR 0041); NULL `option1` from an older core, its label the value. */
  option1: string | null;
  option2: string | null;
}

/** A product row as the storefront lists it: the row and, as JSON, its active
 *  variants. NULL from a query that did not ask for them. `card_second_image`
 *  is the second photo of its gallery (ticket #319), absent or NULL likewise.
 *  `card_price_history` is what its reduction's reference is read from
 *  (ticket #316), set only while a reduction may be in force. */
export type ListedProduct = Product & {
  card_variants: string | null;
  card_second_image?: string | null;
  card_price_history?: string | null;
  /** The second axis's name (ADR 0041), for a card whose swatches stand for it. */
  card_option2_name?: string | null;
};

/**
 * Each row's active variants, as a JSON array of arrays. The image join is
 * held to the variant's OWN product's gallery: a variant can only point at an
 * image of its product (migration 0018), and a stale id must not borrow
 * another product's photo. Order is restored in JS, by position then id —
 * SQLite does not promise the order an aggregate sees its rows in.
 */
const CARD_VARIANTS_COLUMN = `(
  SELECT json_group_array(json_array(v.id, v.label, v.price_cents, v.stock, v.position, pi.image_key, pi.alt, v.net_quantity, v.net_unit, v.option1, v.option2))
    FROM product_variants v
    LEFT JOIN product_images pi ON pi.id = v.image_id AND pi.product_id = v.product_id
   WHERE v.product_id = page.id AND v.active = 1
)`;

/**
 * The second photo of each row's gallery (ticket #319), as `[image_key, alt]`:
 * the gallery's order, `position` then `id`, as the product page shows it —
 * the first is the product's own `image_key`. One step of
 * `idx_product_images_product` per card, in the same wrapper as the variants,
 * so a list still costs one call however many cards it holds.
 */
const CARD_SECOND_IMAGE_COLUMN = `(
  SELECT json_array(pi.image_key, pi.alt)
    FROM product_images pi
   WHERE pi.product_id = page.id
   ORDER BY pi.position, pi.id
   LIMIT 1 OFFSET 1
)`;

/**
 * What a row's reduction is compared with (ticket #316): its prices and past
 * reductions, as JSON, only while a reduction may be in force. A row without
 * one costs nothing more than the CASE that says so.
 */
const CARD_PRICE_HISTORY_COLUMN = priceHistoryColumn('page');

/** The second axis's name (ADR 0041): one step of its UNIQUE index per card. */
const CARD_OPTION2_NAME_COLUMN = `(SELECT o.name FROM product_options o WHERE o.product_id = page.id AND o.position = 2)`;
/**
 * A product listing, each row carrying its active variants and the second
 * photo of its gallery.
 *
 * `listing` selects whole product rows (`SELECT *`, `SELECT DISTINCT p.*`) and
 * keeps its own ORDER BY and LIMIT, so the page is cut BEFORE the variants are
 * read. `order` is the same clause, repeated outside: a subquery's order does
 * not survive the query around it. Both come from code — a clause of
 * features/products/sort.ts, never request input. The listing's bound
 * parameters keep their positions.
 */
export function withCardVariants(listing: string, order?: string): string {
  return `SELECT page.*, ${CARD_VARIANTS_COLUMN} AS card_variants,
    ${CARD_SECOND_IMAGE_COLUMN} AS card_second_image,
    ${CARD_PRICE_HISTORY_COLUMN} AS card_price_history,
    ${CARD_OPTION2_NAME_COLUMN} AS card_option2_name FROM (${listing}) AS page${
    order ? ` ORDER BY ${order}` : ''
  }`;
}

/**
 * The same columns for rows that arrived without them — search results, whose
 * providers each write their own query. One statement for the whole page,
 * binding the ids once: `SELECT id, card_variants, card_second_image,
 * card_price_history` for
 * `count` ids.
 */
export function cardVariantsForIdsSql(count: number): string {
  const placeholders = Array.from({ length: count }, () => '?').join(', ');
  return `SELECT page.id AS id, ${CARD_VARIANTS_COLUMN} AS card_variants,
    ${CARD_SECOND_IMAGE_COLUMN} AS card_second_image,
    ${CARD_PRICE_HISTORY_COLUMN} AS card_price_history,
    ${CARD_OPTION2_NAME_COLUMN} AS card_option2_name
    FROM (SELECT id, sale_percent, sale_starts_on, sale_ends_on FROM products WHERE id IN (${placeholders})) AS page`;
}

/** The second photo back from its column: tolerant, as the variants are — a
 *  NULL, a malformed value or a key that is not a string is no photo. */
export function parseCardSecondImage(raw: string | null | undefined): { image_key: string; alt: string | null } | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || typeof parsed[0] !== 'string' || !parsed[0]) return null;
  return { image_key: parsed[0], alt: typeof parsed[1] === 'string' && parsed[1] ? parsed[1] : null };
}

const isInteger = (value: unknown): value is number => Number.isInteger(value);

/**
 * Decode the column. Tolerant by design: a NULL (a query that did not ask), a
 * malformed value, or an entry of the wrong shape yields fewer variants, never
 * an exception on a public page — the card then reads as a product without.
 */
export function parseCardVariants(raw: string | null | undefined): CardVariantRow[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const rows: CardVariantRow[] = [];
  for (const entry of parsed) {
    if (!Array.isArray(entry)) continue;
    const [id, label, price, stock, position, imageKey, imageAlt, netQuantity, netUnit, option1, option2] = entry as unknown[];
    if (!isInteger(id) || typeof label !== 'string' || !isInteger(price) || !isInteger(stock)) continue;
    rows.push({
      id,
      label,
      price_cents: price,
      stock,
      position: isInteger(position) ? position : 0,
      image_key: typeof imageKey === 'string' && imageKey ? imageKey : null,
      image_alt: typeof imageAlt === 'string' && imageAlt.trim() ? imageAlt : null,
      net_quantity: typeof netQuantity === 'number' && Number.isFinite(netQuantity) ? netQuantity : null,
      net_unit: typeof netUnit === 'string' && netUnit ? netUnit : null,
      option1: typeof option1 === 'string' && option1.trim() ? option1 : null,
      option2: typeof option2 === 'string' && option2.trim() ? option2 : null,
    });
  }
  return rows.sort((a, b) => a.position - b.position || a.id - b.id);
}
