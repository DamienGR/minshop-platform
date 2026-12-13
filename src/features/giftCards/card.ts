import { t } from '../i18n/index.ts';
import { formatDateTime } from '../i18n/format.ts';

/**
 * Gift cards with a balance (ADR 0040), the rules alone: no binding, no
 * clock, so the checkout, the settlement and the admin read the same answers
 * and the tests reach every one of them.
 *
 * A card is sold as a product (`products.gift_card`), becomes a code once its
 * order is paid, and pays all or part of a later order through the cart's
 * « Code promo ou carte cadeau » field. Its balance is the sum of its ledger
 * less what pending checkouts hold (features/giftCards/db.ts): never a
 * counter.
 */

/** The hidden field that carries an applied card from step to step. */
export const GIFT_CARD_FIELD = 'gift_card_code';

/** A row of `gift_cards` (migration 0078). */
export interface GiftCard {
  id: number;
  public_id: string;
  /** Capitals, as `normalizeDiscountCode()` leaves what the buyer typed. */
  code: string;
  /** The order that sold it; null for none (none is written today). */
  order_id: number | null;
  initial_cents: number;
  currency: string;
  /** The last day it pays, in the shop's calendar, included; null = none. */
  ends_on: string | null;
  active: number;
  created_at: string;
}

/** A card the checkout accepted, and what it can still pay. */
export interface AppliedGiftCard {
  id: number;
  code: string;
  balanceCents: number;
}

/** A card's spend held by a reservation (features/orders/reservations.ts). */
export interface HeldGiftCard {
  id: number;
  cents: number;
  /** Today in the shop's calendar: the statement refuses a card past its last day. */
  today: string;
}

export type GiftCardRefusal = 'off' | 'expired' | 'empty';

export type GiftCardJudgement =
  | { ok: true; card: AppliedGiftCard }
  | { ok: false; reason: GiftCardRefusal; message: string };

/**
 * Judge a card found by its code. Unlike a discount code, its refusals say
 * what happened: a 60-bit code is not guessed (ADR 0033), so whoever types
 * it holds the card, and an expired one is the merchant's to extend.
 */
export function judgeGiftCard(
  card: GiftCard,
  ctx: { today: string; balanceCents: number },
): GiftCardJudgement {
  const refuse = (reason: GiftCardRefusal): GiftCardJudgement => ({
    ok: false,
    reason,
    message: t(`giftCard.error.${reason}`),
  });
  if (card.active !== 1) return refuse('off');
  if (card.ends_on && ctx.today > card.ends_on) return refuse('expired');
  if (ctx.balanceCents <= 0) return refuse('empty');
  return { ok: true, card: { id: card.id, code: card.code, balanceCents: ctx.balanceCents } };
}

export interface GiftCardSpend {
  /** What the card pays. */
  spendCents: number;
  /** What the payment method is left to charge. */
  dueCents: number;
}

/**
 * What a card of `balanceCents` pays of an order: the items after any
 * discount code, plus the delivery.
 *
 * It pays the delivery only when it pays the whole order. Otherwise a
 * payment method charges the rest, and Stripe applies a reduction to the
 * items alone (a coupon never touches a shipping rate), as the other rails
 * do with a discount code: the card then pays at most the items, and the
 * delivery stays with the payment.
 */
export function giftCardSpend(input: {
  balanceCents: number;
  /** The items, a discount code already taken off. */
  itemsCents: number;
  shippingCents: number;
}): GiftCardSpend {
  const items = Math.max(0, input.itemsCents);
  const full = items + Math.max(0, input.shippingCents);
  const balance = Math.max(0, input.balanceCents);
  if (balance >= full) return { spendCents: full, dueCents: 0 };
  const spendCents = Math.min(balance, items);
  return { spendCents, dueCents: full - spendCents };
}

/**
 * The amount on which an order's VAT is taken (ADR 0040, point 6): what the
 * buyer paid, plus what a card paid (a means of payment, not a reduction),
 * less the cards the order sold (a voucher carries no VAT at the sale).
 */
export function vatBaseCents(input: { paidCents: number; giftCardCents: number; cardLinesCents: number }): number {
  return Math.max(0, input.paidCents + input.giftCardCents - input.cardLinesCents);
}

/**
 * The last day a card sold today pays: `months` later, the same day, or the
 * last day of that month when it is shorter (31 January plus one month is the
 * end of February). Zero months or less: no end.
 */
export function giftCardEndsOn(today: string, months: number): string | null {
  if (!Number.isInteger(months) || months <= 0) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  // Day 0 of the next month is the last day of this one.
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${targetYear}-${pad(targetMonth)}-${pad(Math.min(day, lastDay))}`;
}

/**
 * A card's code as it is stored, from what the buyer typed (already through
 * `normalizeDiscountCode()`): the groups' dashes are optional, and the
 * letters Crockford's alphabet leaves out read as the digits they look like
 * (O as 0, I and L as 1), since a code is read off a card or an e-mail. Text
 * that cannot be a card's code comes back as it was.
 */
export function canonicalGiftCardCode(typed: string): string {
  const bare = typed.replace(/-/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (!/^[0-9A-HJKMNP-TV-Z]{12}$/.test(bare)) return typed;
  return `${bare.slice(0, 4)}-${bare.slice(4, 8)}-${bare.slice(8)}`;
}
export type GiftCardState = 'active' | GiftCardRefusal;

/** A card's state as the admin lists it: active, or why the checkout would refuse it. */
export function giftCardState(card: GiftCard, ctx: { today: string; balanceCents: number }): GiftCardState {
  const judged = judgeGiftCard(card, ctx);
  return judged.ok ? 'active' : judged.reason;
}

/** One card the buyer's order sold, as its page and its e-mail print it. */
export function issuedCardLine(card: { code: string; ends_on: string | null }, amount: string): string {
  return card.ends_on
    ? t('giftCard.issued.line', { code: card.code, montant: amount, date: calendarDayLabel(card.ends_on) })
    : t('giftCard.issued.lineNoEnd', { code: card.code, montant: amount });
}

/** A day of the shop's calendar ('YYYY-MM-DD') as a sentence reads it: « 13 décembre 2027 ». */
export function calendarDayLabel(day: string): string {
  // Noon UTC names the same day in every time zone.
  return formatDateTime(new Date(`${day}T12:00:00Z`), { dateStyle: 'long' }, 'UTC');
}

/**
 * A card's code as a page may print it beside the buyer's order: its last
 * group only. The code is money; the buyer has it, the summary needs no more
 * than to tell two cards apart.
 */
export function maskGiftCardCode(code: string): string {
  const last = code.slice(-4);
  return `…${last}`;
}
