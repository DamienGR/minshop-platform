/**
 * A rate limited to postal codes (ticket #317): a caterer, a florist or a
 * greengrocer who delivers around the shop, and only there. The merchant types
 * codes or prefixes (`46`, `46100`, `12700`); an address matches when its code
 * starts with one of them. No radius: that would need a third-party geocoder.
 *
 * Pure: the calculator, the shipping document and the admin form share it.
 */

/** Codes or prefixes one rate may list. */
export const POSTAL_CODES_MAX = 100;

/** A code or prefix as stored: letters and digits, spaces and dashes taken out. */
const POSTAL_PREFIX = /^[A-Z0-9]{1,10}$/;

/** An address's code as compared: « SW1A 1AA » and « sw1a1aa » are one code. */
export function normalizePostalCode(raw: string): string {
  return raw.replace(/[\s\-‐-―]/g, '').toUpperCase();
}

/** Whether a stored list is one a document may hold. */
export function validPostalCodes(codes: unknown): codes is string[] {
  return (
    Array.isArray(codes) &&
    codes.length > 0 &&
    codes.length <= POSTAL_CODES_MAX &&
    codes.every((code) => typeof code === 'string' && POSTAL_PREFIX.test(code))
  );
}

/**
 * The admin field → the list to store, deduplicated in the merchant's order:
 * codes separated by commas, semicolons or new lines. Empty is no limit
 * (`[]`); a code that is not one, or too many, is an error.
 *
 * Stricter than an address: a space or a dash inside a token is refused, not
 * dropped. « 46100 46200 » would otherwise be stored as one code no address
 * ever has, and « 12 700 » split as « 12 » would serve a whole department;
 * either way the rate would silently go where the merchant did not mean.
 */
export function parsePostalCodeList(raw: string): { codes: string[] } | { error: 'code' | 'count'; code?: string } {
  const codes: string[] = [];
  for (const token of raw.split(/[,;\r\n]+/)) {
    const code = token.trim().toUpperCase();
    if (code === '') continue;
    if (!POSTAL_PREFIX.test(code)) return { error: 'code', code: token.trim() };
    if (!codes.includes(code)) codes.push(code);
  }
  return codes.length > POSTAL_CODES_MAX ? { error: 'count' } : { codes };
}

/** The list as the admin field shows it. */
export function postalCodesText(codes: readonly string[] | null | undefined): string {
  return (codes ?? []).join(', ');
}

/** Whether an address's code is served by the list. No code, no match: a rate
 *  limited to some codes is never offered where the address is not known. */
export function postalCodeMatches(codes: readonly string[], postalCode: string | null | undefined): boolean {
  if (!postalCode) return false;
  const code = normalizePostalCode(postalCode);
  return code !== '' && codes.some((prefix) => code.startsWith(prefix));
}
