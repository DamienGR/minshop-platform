import { env } from 'cloudflare:workers';
import { getConfig } from '../../config';
import { purgeCacheTags } from '../cache/purge';
import { CACHE_TAG } from '../cache/tags';
import { logSafe } from '../observability/logSafe';
import { prewarmImageTransforms } from '../products/image';
import { getSetting } from '../settings/db';
import { getStorage } from '../storage';
import type { Media } from './db';
import { optimizeStoredMedia, tally, type OptimizeTally } from './optimize';

/**
 * The Worker's side of « Optimiser » (ticket #255), shared by the button under
 * one photo and the pass over every heavy one: the bindings, then what a
 * changed photo asks of the storefront once the batch is done.
 *
 * The caller has checked `env.IMAGES`; without it nothing here is reached.
 */
export async function runOptimizations(
  photos: Media[],
  total: OptimizeTally,
  context: { waitUntil?: (promise: Promise<unknown>) => void; origin: string },
): Promise<{ total: OptimizeTally; lastId: number }> {
  const images = env.IMAGES;
  if (!images) return { total, lastId: photos.at(-1)?.id ?? 0 };
  const config = getConfig().images;
  const storage = getStorage();

  const moves: Array<{ oldKey: string; newKey: string }> = [];
  let lastId = 0;
  for (const photo of photos) {
    const result = await optimizeStoredMedia(env.DB, storage, images, photo, config.maxWidth);
    total = tally(total, result);
    if (result.status === 'optimized') moves.push(result);
    lastId = photo.id;
  }
  await settleMovedPhotos(moves, context);
  return { total, lastId };
}

/**
 * What photos moved to a new key ask of the storefront once their batch is
 * done: « Optimiser », and the cleaning of their metadata (ticket #291,
 * `metadataPass.ts`).
 */
export async function settleMovedPhotos(
  moves: ReadonlyArray<{ oldKey: string; newKey: string }>,
  context: { waitUntil?: (promise: Promise<unknown>) => void; origin: string },
): Promise<void> {
  if (moves.length === 0) return;

  // Any storefront page may show one of them: a card, a gallery, a category's
  // tile, a page, the logo in the shell. Every one carries both tags.
  await purgeCacheTags([CACHE_TAG.shell, CACHE_TAG.catalog]);

  // `/images/<old key>` is gone from the bucket, but each data centre that
  // served it keeps its copy until the copy is evicted: a Worker can delete
  // only its own data centre's. The others answer the old address until then,
  // and nothing names it any more (src/pages/images/[...key].ts).
  if (typeof caches !== 'undefined') {
    for (const { oldKey } of moves) {
      try {
        await caches.default.delete(new Request(`${context.origin}/images/${oldKey}`));
      } catch (error) {
        console.error(JSON.stringify({ event: 'image_cache_delete_failed', key: oldKey, message: logSafe(error) }));
      }
    }
  }

  // The responsive ladder of each new key, behind the response, as an upload
  // warms its own (src/pages/api/admin/media.ts).
  const baseUrl = getConfig().images.baseUrl;
  if (context.waitUntil && baseUrl) {
    context.waitUntil(
      (async () => {
        if ((await getSetting(env.DB, 'image_delivery')) !== 'cloudflare') return;
        for (const { newKey } of moves) await prewarmImageTransforms(newKey, baseUrl, context.origin);
      })().catch((error) => console.error(JSON.stringify({ event: 'image_prewarm_failed', message: logSafe(error) }))),
    );
  }
}
