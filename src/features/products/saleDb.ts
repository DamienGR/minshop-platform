import type { D1Database } from '@cloudflare/workers-types';
import { priceHistoryColumn } from './sale';
import type { StoredSale } from './saleForm';

/**
 * A product's reduction in D1 (ticket #316). Its own statement, apart from
 * `updateProduct()`: only the edit form carries the section, so the create
 * route, the mobile screen and the catalogue import never write it by
 * omission. Migration 0075's triggers keep the history and move the page's
 * date for the sitemap.
 */
export async function saveProductSale(db: D1Database, productId: number, sale: StoredSale): Promise<void> {
  await db
    .prepare('UPDATE products SET sale_percent = ?, sale_starts_on = ?, sale_ends_on = ? WHERE id = ?')
    .bind(sale.sale_percent, sale.sale_starts_on, sale.sale_ends_on, productId)
    .run();
}

/** What the reduction is compared with, as the storefront reads it; null
 *  while none may be in force. The edit page's preview uses it. */
export async function readPriceHistory(db: D1Database, productId: number): Promise<string | null> {
  const row = await db
    .prepare(`SELECT ${priceHistoryColumn('p')} AS history FROM products p WHERE p.id = ?`)
    .bind(productId)
    .first<{ history: string | null }>();
  return row?.history ?? null;
}
