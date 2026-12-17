/**
 * The sale of alcohol (ticket #311, ADR 0039).
 *
 * A shop that sells alcohol at a distance works under three obligations: the
 * buyer proves being of age (code de la santé publique, art. L3342-1), which
 * online means a box ticked at the order; the banner of the arrêté du
 * 17 octobre 2016 stands across the home page and the payment pages, drawn by
 * the core to the arrêté's graphic rules (AlcoholBanner.astro); and the health
 * message stands on every page that shows the products.
 *
 * ONE predicate, as for the terms (terms.ts): the box renders and the server
 * refuses exactly when `legal.alcohol` is on. The switch is build-time, held
 * to the manifest's `commerce.alcohol` by `npm run config:validate`
 * (scripts/store-alcohol.mjs).
 *
 * Pure: no D1, no env. The caller passes `getConfig().legal`.
 */

/** The field the box posts, on the cart, /checkout and Buy now. */
export const AGE_FIELD = 'confirm_age';

export interface AlcoholGate {
  /** The shop sells alcohol: the box is asked, and the server enforces it. */
  required: boolean;
}

export interface AlcoholLegal {
  alcohol?: boolean;
}

/** The gate of this build. */
export function alcoholGate(legal: AlcoholLegal): AlcoholGate {
  return { required: legal.alcohol === true };
}

/** True when the server must refuse: the shop sells alcohol and the box is not ticked. */
export function ageRefused(gate: AlcoholGate, confirmed: boolean): boolean {
  return gate.required && !confirmed;
}

/**
 * The moment the buyer certified being of age, to keep on the reservation and
 * then the order: ISO-8601 UTC, second precision, the shape SQLite's
 * datetime() writes (as `consentFor()` does). Null when nothing was asked.
 */
export function ageConfirmedAt(gate: AlcoholGate, confirmed: boolean, now: Date = new Date()): string | null {
  if (!gate.required || !confirmed) return null;
  return now.toISOString().slice(0, 19).replace('T', ' ');
}
