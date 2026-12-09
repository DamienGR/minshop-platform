import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import {
  METADATA_BATCH,
  checkStoredMedia,
  cleanStoredMedia,
  countForPassAfter,
  listForPass,
  metadataResultHref,
  readMetadataTally,
  readPass,
  tallyMetadata,
} from '../../../../features/media/metadataPass';
import { readCursor } from '../../../../features/media/optimize';
import { settleMovedPhotos } from '../../../../features/media/optimizeRun';
import { getStorage } from '../../../../features/storage';
import { t } from '../../../../features/i18n';

export const prerender = false;

// POST /api/admin/media/metadata — one step of a pass over the photos stored
// before ticket #291: `pass=check` reads the next METADATA_BATCH photos never
// read and records what they carry; `pass=clean` stores the next ones that
// carry something again without it, under a new key. Each step redirects to
// Médias with the cursor `after` and the running tally, which « Continuer »
// posts back, as « Optimiser » does (`optimize.ts`).
export const POST: APIRoute = async ({ request, redirect, locals }) => {
  const form = await request.formData();
  const field = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' ? value : null;
  };
  const pass = readPass(field('pass'));
  if (!pass) {
    return redirect(`/admin/media?error=${encodeURIComponent(t('admin.media.error.unknownAction'))}`, 303);
  }
  const after = readCursor(field('after'));
  let total = readMetadataTally(field);

  const photos = await listForPass(env.DB, pass, after, METADATA_BATCH);
  if (photos.length === 0) {
    return redirect(metadataResultHref({ pass, state: 'done', total }), 303);
  }

  const storage = getStorage();
  const moves: Array<{ oldKey: string; newKey: string }> = [];
  let lastId = after;
  for (const photo of photos) {
    const result =
      pass === 'check'
        ? await checkStoredMedia(env.DB, storage, photo)
        : await cleanStoredMedia(env.DB, storage, photo);
    total = tallyMetadata(total, result);
    if (result.status === 'cleaned') moves.push(result);
    lastId = photo.id;
  }

  const ctx = locals.cfContext;
  await settleMovedPhotos(moves, {
    waitUntil: ctx ? (promise) => ctx.waitUntil(promise) : undefined,
    origin: new URL(request.url).origin,
  });
  const remaining = await countForPassAfter(env.DB, pass, lastId);
  return redirect(
    metadataResultHref({ pass, state: remaining > 0 ? 'running' : 'done', total, after: lastId, remaining }),
    303,
  );
};
