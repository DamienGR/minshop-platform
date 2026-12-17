import Stripe from 'stripe';

/**
 * The rights the shop's Stripe key needs: one per kind of call `./stripe.ts`
 * makes. A secret key (sk_…) holds them all; a restricted key (rk_…), the one
 * the agency's recipe asks for (docs/certification/comptes-et-acces.md §1),
 * holds only those ticked when it was made.
 *
 * The recipe listed three until a shop paid for the missing fourth: codes
 * (ADR 0033) and gift cards (ADR 0040) reach Stripe as a coupon made for the
 * session, and a key without Coupons in write failed every card payment
 * that carried one, behind « Ce moyen de paiement est momentanément
 * indisponible ». So a typed key is asked of Stripe before it is stored.
 */
export const STRIPE_KEY_RIGHTS = [
  'checkout_sessions_write',
  'shipping_rates_read',
  'refunds_write',
  'coupons_write',
] as const;
export type StripeKeyRight = (typeof STRIPE_KEY_RIGHTS)[number];

/** What one probe's answer says about its right. */
export type ProbeOutcome = 'held' | 'missing' | 'unknown_key' | 'inconclusive';

export type StripeKeyCheck =
  | { verdict: 'ok' }
  | { verdict: 'unknown_key' }
  | { verdict: 'missing_rights'; rights: StripeKeyRight[] }
  | { verdict: 'inconclusive' };

/**
 * Each probe names an object that cannot exist, so nothing is created or
 * changed on the account. A key that holds the right gets as far as the
 * lookup, and Stripe answers 404; a restricted key without it is stopped at
 * the endpoint with a 403 that names the permission.
 */
const PROBE_ID = 'minshop_rights_probe';
const PROBES: Record<StripeKeyRight, (stripe: Stripe) => Promise<unknown>> = {
  checkout_sessions_write: (stripe) => stripe.checkout.sessions.expire(`cs_${PROBE_ID}`),
  shipping_rates_read: (stripe) => stripe.shippingRates.retrieve(`shr_${PROBE_ID}`),
  refunds_write: (stripe) => stripe.refunds.update(`re_${PROBE_ID}`, {}),
  coupons_write: (stripe) => stripe.coupons.update(PROBE_ID, {}),
};

/**
 * Read by status, as the SDK classifies them: 401 is a key Stripe does not
 * know, 403 a right it lacks, 400 or 404 a request that got past both. A
 * network failure, a rate limit or a Stripe outage proves nothing.
 */
export function probeOutcome(error: unknown): ProbeOutcome {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  if (status === 401) return 'unknown_key';
  if (status === 403) return 'missing';
  if (status === 400 || status === 404) return 'held';
  return 'inconclusive';
}

/**
 * The key as a whole. A definite refusal wins over silence: one 403 names a
 * missing right even when another probe could not reach Stripe, while a probe
 * that proved nothing never refuses a key — an outage must not stop the
 * agency from saving one.
 */
export function keyVerdict(outcomes: Record<StripeKeyRight, ProbeOutcome>): StripeKeyCheck {
  if (STRIPE_KEY_RIGHTS.some((right) => outcomes[right] === 'unknown_key')) return { verdict: 'unknown_key' };
  const missing = STRIPE_KEY_RIGHTS.filter((right) => outcomes[right] === 'missing');
  if (missing.length > 0) return { verdict: 'missing_rights', rights: missing };
  return STRIPE_KEY_RIGHTS.every((right) => outcomes[right] === 'held') ? { verdict: 'ok' } : { verdict: 'inconclusive' };
}

/**
 * Asks Stripe what `secretKey` may do. One attempt per probe, and a short
 * timeout: the merchant is waiting on the save.
 */
export async function checkStripeKeyRights(secretKey: string, fetchFn?: typeof fetch): Promise<StripeKeyCheck> {
  const stripe = new Stripe(secretKey, {
    httpClient: Stripe.createFetchHttpClient(fetchFn),
    maxNetworkRetries: 0,
    timeout: 8_000,
  });
  const outcomes = await Promise.all(
    STRIPE_KEY_RIGHTS.map(async (right): Promise<[StripeKeyRight, ProbeOutcome]> => {
      try {
        await PROBES[right](stripe);
        return [right, 'held'];
      } catch (error) {
        return [right, probeOutcome(error)];
      }
    }),
  );
  return keyVerdict(Object.fromEntries(outcomes) as Record<StripeKeyRight, ProbeOutcome>);
}
