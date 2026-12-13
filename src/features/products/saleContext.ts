import { getConfig } from '../../config';
import { calendarDate } from '../i18n/format';
import type { SaleContext } from './sale';

/**
 * Today in the shop's calendar, for the reductions (ticket #316): the zone of
 * Admin → Réglages, else the build's. Every surface that shows or charges a
 * price asks this, so the card, the page, the cart and the checkout agree on
 * the day a reduction starts or ends. A surface that has not read the
 * settings (an /api/ route the middleware leaves bare) passes none and gets
 * the build's zone, as a discount code's check does.
 */
export function saleContext(settings?: { timeZone: string | null } | null, now: Date = new Date()): SaleContext {
  const timeZone = settings?.timeZone ?? getConfig().timeZone;
  return { today: calendarDate(now, timeZone), timeZone };
}
