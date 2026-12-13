import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { activeHomeSelections } from '../../../features/homeSelections/active';
import { saveHomeSelections } from '../../../features/homeSelections/db';
import { parseHomeSelectionsForm } from '../../../features/homeSelections/selections';
import { listCategories } from '../../../features/categories/db';
import { CACHE_TAG } from '../../../features/cache/tags';
import { purgeCacheTags } from '../../../features/cache/purge';

export const prerender = false;

const SCREEN = '/admin/theme-texts';

// POST /api/admin/home-selections — save the home's rows (ticket #313), all of
// them or none: a source that names nothing refuses the whole form.
export const POST: APIRoute = async ({ request, redirect }) => {
  const form = await request.formData();
  const categoryIds = new Set((await listCategories(env.DB)).map((category) => category.id));
  const parsed = parseHomeSelectionsForm(form, activeHomeSelections, categoryIds);
  if ('error' in parsed) return redirect(`${SCREEN}?error=${encodeURIComponent(parsed.error)}#selections`, 303);

  await saveHomeSelections(env.DB, parsed.writes);
  // The rows are on the home, which carries `catalog` like every document.
  await purgeCacheTags([CACHE_TAG.catalog]);
  return redirect(`${SCREEN}?selections=saved#selections`, 303);
};
