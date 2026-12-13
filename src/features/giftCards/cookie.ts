import type { AstroCookies } from 'astro';
import { DISCOUNT_CODE_MAX_LENGTH, normalizeDiscountCode } from '../discounts/code.ts';

/**
 * The gift card a buyer applied in the cart (ADR 0040), kept between pages
 * beside the discount code's cookie (features/discounts/cookie.ts), whose
 * rules it follows: the text alone, judged again on every page; httpOnly,
 * since a card's code is money; a visit long.
 */
const COOKIE = 'gift_card';

export function readAppliedCard(cookies: AstroCookies): string {
  const code = normalizeDiscountCode(cookies.get(COOKIE)?.value ?? '');
  return code.length <= DISCOUNT_CODE_MAX_LENGTH ? code : '';
}

export function writeAppliedCard(cookies: AstroCookies, code: string, secure: boolean): void {
  if (!code) {
    cookies.delete(COOKIE, { path: '/' });
    return;
  }
  cookies.set(COOKIE, code, { path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge: 60 * 60 * 24 });
}
