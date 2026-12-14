import type { D1Database } from '@cloudflare/workers-types';
import { normalizeDiscountCode, type AppliedDiscount } from '../discounts/code.ts';
import { checkDiscountCode } from '../discounts/db.ts';
import { discountFieldShown, discountsOn } from '../discounts/enabled.ts';
import type { StoreSettings } from '../settings/db.ts';
import { t } from '../i18n/index.ts';
import { canonicalGiftCardCode, type AppliedGiftCard } from './card.ts';
import { checkGiftCard, hasActiveGiftCard } from './db.ts';

/**
 * The « Code promo ou carte cadeau » field (ADR 0033, ADR 0040): one field,
 * two slots. What the buyer types is a gift card's code or a discount code;
 * a card already applied rides apart (a cookie in the cart, a hidden field
 * from step to step), so a discount code and a card add up, and a second
 * card is refused rather than swapped behind the buyer's back.
 *
 * A card is judged whatever « Codes promo » says in Admin → Réglages: that
 * switch turns the shop's discounts off, never the cards it sold, which are
 * money its buyers hold.
 */

type Settings = Pick<StoreSettings, 'discountsEnabled'> | null | undefined;

export interface CodeFields {
  /** The field's text, posted or brought back; '' for none. */
  typed: unknown;
  /** Whether the form posted the field at all: a discount code is judged only then. */
  fieldPosted: boolean;
  /** The card applied before, carried by a cookie or a hidden field; '' for none. */
  carriedCard: unknown;
  /** The items a discount code applies to: the basket less the cards it sells. */
  discountableCents: number;
  currency: string;
  timeZone: string;
}

export interface CodeFieldsJudgement {
  discount: AppliedDiscount | null;
  giftCard: AppliedGiftCard | null;
  /** The refusal, as the buyer reads it; null when nothing was refused. */
  error: string | null;
  /** The field held a card's code, so it holds no discount code. */
  typedCard: boolean;
}

export async function judgeCodeFields(
  db: D1Database,
  settings: Settings,
  input: CodeFields,
): Promise<CodeFieldsJudgement> {
  const typed = normalizeDiscountCode(input.typed);
  const carried = normalizeDiscountCode(input.carriedCard);
  const typedJudged = typed ? await checkGiftCard(db, typed, { timeZone: input.timeZone }) : null;
  if (typedJudged) {
    if (carried && canonicalGiftCardCode(carried) !== canonicalGiftCardCode(typed)) {
      return { discount: null, giftCard: null, error: t('giftCard.error.second'), typedCard: true };
    }
    return typedJudged.ok
      ? { discount: null, giftCard: typedJudged.card, error: null, typedCard: true }
      : { discount: null, giftCard: null, error: typedJudged.message, typedCard: true };
  }

  let discount: AppliedDiscount | null = null;
  if (typed && input.fieldPosted && discountsOn(settings)) {
    const judged = await checkDiscountCode(db, typed, {
      subtotalCents: input.discountableCents,
      currency: input.currency,
      timeZone: input.timeZone,
    });
    if (judged && !judged.ok) return { discount: null, giftCard: null, error: judged.message, typedCard: false };
    discount = judged?.discount ?? null;
  }
  const carriedJudged = carried ? await checkGiftCard(db, carried, { timeZone: input.timeZone }) : null;
  if (carriedJudged && !carriedJudged.ok) {
    return { discount, giftCard: null, error: carriedJudged.message, typedCard: false };
  }
  return { discount, giftCard: carriedJudged?.ok ? carriedJudged.card : null, error: null, typedCard: false };
}

/**
 * Whether a page draws the field: a discount code to type (`discountFieldShown()`),
 * a card the buyer carries, or any card the shop sold still switched on.
 */
export async function codeFieldShown(
  db: D1Database,
  settings: Settings,
  carriedCode: string,
  carriedCard: string,
): Promise<boolean> {
  if (carriedCard !== '') return true;
  if (await discountFieldShown(db, settings, carriedCode)) return true;
  return carriedCode !== '' || hasActiveGiftCard(db);
}

/** What a discount code applies to: every line but the gift cards it sells (ADR 0040). */
export function discountableCents(
  lines: ReadonlyArray<{ product: { gift_card?: number | null }; unitPriceCents: number; qty: number }>,
): number {
  return lines.reduce((sum, line) => sum + (line.product.gift_card === 1 ? 0 : line.unitPriceCents * line.qty), 0);
}
