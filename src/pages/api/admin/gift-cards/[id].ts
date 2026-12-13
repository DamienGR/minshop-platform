import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getGiftCardByPublicId, setGiftCardActive, setGiftCardEndsOn } from '../../../../features/giftCards/db';
import { parsePublicId } from '../../../../features/ids/publicId';
import { t } from '../../../../features/i18n';

export const prerender = false;

// POST /api/admin/gift-cards/:id — switch a sold card on or off
// (`_action=toggle`), or move its last day (`_action=ends_on`, empty for none)
// (ADR 0040). Neither touches its ledger: the balance stays what it was.
// :id is the gft_ public ID; numeric row ids are not accepted.
export const POST: APIRoute = async ({ request, params, redirect }) => {
  const publicId = parsePublicId(params.id, 'giftCard');
  const card = publicId ? await getGiftCardByPublicId(env.DB, publicId) : null;
  if (!card) return new Response(t('admin.giftCards.notFound'), { status: 404 });

  const form = await request.formData();
  const action = String(form.get('_action') ?? '');
  const page = `/admin/gift-cards/${publicId}`;

  if (action === 'toggle') {
    await setGiftCardActive(env.DB, card.id, card.active !== 1);
    return redirect(`${page}?saved=1`, 303);
  }

  if (action === 'ends_on') {
    const raw = String(form.get('ends_on') ?? '').trim();
    if (raw !== '' && !isCalendarDay(raw)) {
      return redirect(`${page}?error=${encodeURIComponent(t('admin.discounts.error.date'))}`, 303);
    }
    await setGiftCardEndsOn(env.DB, card.id, raw === '' ? null : raw);
    return redirect(`${page}?saved=1`, 303);
  }

  return redirect(page, 303);
};

/** 'YYYY-MM-DD', and a day the calendar has: no 31 April. */
function isCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}
