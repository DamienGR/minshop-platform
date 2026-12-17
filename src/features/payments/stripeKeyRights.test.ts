import { describe, expect, it } from 'vitest';
import {
  STRIPE_KEY_RIGHTS,
  checkStripeKeyRights,
  keyVerdict,
  probeOutcome,
  type ProbeOutcome,
  type StripeKeyRight,
} from './stripeKeyRights';

/**
 * The check behind « Enregistrer » on Réglages → Paiements → Carte (Stripe).
 * Stripe is played by a fetch that answers as its API does, through the real
 * SDK, so the endpoint each right is probed on and the way the SDK sorts its
 * answers are both pinned.
 */

const ENDPOINTS: Record<StripeKeyRight, string> = {
  checkout_sessions_write: 'POST /v1/checkout/sessions/cs_minshop_rights_probe/expire',
  shipping_rates_read: 'GET /v1/shipping_rates/shr_minshop_rights_probe',
  refunds_write: 'POST /v1/refunds/re_minshop_rights_probe',
  coupons_write: 'POST /v1/coupons/minshop_rights_probe',
};

/** Stripe's error bodies, as its API writes them. */
const answers = {
  missingObject: () =>
    Response.json(
      { error: { code: 'resource_missing', message: 'No such object', type: 'invalid_request_error' } },
      { status: 404 },
    ),
  noPermission: () =>
    Response.json(
      {
        error: {
          message:
            'The provided key does not have the required permissions for this endpoint. Having the rak_coupon_write permission would allow this request to continue.',
          type: 'invalid_request_error',
        },
      },
      { status: 403 },
    ),
  unknownKey: () =>
    Response.json({ error: { message: 'Invalid API Key provided', type: 'invalid_request_error' } }, { status: 401 }),
  outage: () => Response.json({ error: { message: 'An unknown error occurred', type: 'api_error' } }, { status: 500 }),
};

/** A Stripe that answers each endpoint as `answer` says, and records what it was asked. */
function fakeStripe(answer: (endpoint: string) => Response | Promise<Response>) {
  const asked: string[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    const endpoint = `${init?.method ?? 'GET'} ${url.pathname}`;
    asked.push(endpoint);
    return answer(endpoint);
  }) as typeof fetch;
  return { fetchFn, asked };
}

describe('the rights of a Stripe key, asked of Stripe', () => {
  it('probes each right on its own endpoint, on objects that cannot exist', async () => {
    const stripe = fakeStripe(answers.missingObject);
    expect(await checkStripeKeyRights('rk_live_suite', stripe.fetchFn)).toEqual({ verdict: 'ok' });
    expect([...stripe.asked].sort()).toEqual(Object.values(ENDPOINTS).sort());
  });

  it('names the right a restricted key was not given: Coupons, the one the recipe forgot', async () => {
    const stripe = fakeStripe((endpoint) =>
      endpoint === ENDPOINTS.coupons_write ? answers.noPermission() : answers.missingObject(),
    );
    expect(await checkStripeKeyRights('rk_live_suite', stripe.fetchFn)).toEqual({
      verdict: 'missing_rights',
      rights: ['coupons_write'],
    });
  });

  it('lists every right missing, in the recipe’s order', async () => {
    const stripe = fakeStripe((endpoint) =>
      endpoint === ENDPOINTS.shipping_rates_read ? answers.missingObject() : answers.noPermission(),
    );
    expect(await checkStripeKeyRights('rk_live_suite', stripe.fetchFn)).toEqual({
      verdict: 'missing_rights',
      rights: ['checkout_sessions_write', 'refunds_write', 'coupons_write'],
    });
  });

  it('says so when Stripe does not know the key', async () => {
    const stripe = fakeStripe(answers.unknownKey);
    expect(await checkStripeKeyRights('rk_live_revoked', stripe.fetchFn)).toEqual({ verdict: 'unknown_key' });
  });

  it('concludes nothing when Stripe cannot be reached or fails', async () => {
    const down = fakeStripe(() => {
      throw new TypeError('fetch failed');
    });
    expect(await checkStripeKeyRights('rk_live_suite', down.fetchFn)).toEqual({ verdict: 'inconclusive' });
    // One try each: the merchant is waiting on the save.
    expect(down.asked).toHaveLength(STRIPE_KEY_RIGHTS.length);
    const failing = fakeStripe(answers.outage);
    expect(await checkStripeKeyRights('rk_live_suite', failing.fetchFn)).toEqual({ verdict: 'inconclusive' });
  });
});

describe('what one answer says', () => {
  it('reads the status the SDK carries', () => {
    expect(probeOutcome({ statusCode: 401 })).toBe('unknown_key');
    expect(probeOutcome({ statusCode: 403 })).toBe('missing');
    expect(probeOutcome({ statusCode: 404 })).toBe('held');
    expect(probeOutcome({ statusCode: 400 })).toBe('held');
    for (const error of [{ statusCode: 429 }, { statusCode: 500 }, new TypeError('fetch failed'), null, undefined]) {
      expect(probeOutcome(error)).toBe('inconclusive');
    }
  });
});

describe('the verdict on the key', () => {
  const all = (outcome: ProbeOutcome) =>
    Object.fromEntries(STRIPE_KEY_RIGHTS.map((right) => [right, outcome])) as Record<StripeKeyRight, ProbeOutcome>;

  it('names a missing right even when another probe proved nothing', () => {
    expect(keyVerdict({ ...all('inconclusive'), coupons_write: 'missing' })).toEqual({
      verdict: 'missing_rights',
      rights: ['coupons_write'],
    });
  });

  it('never refuses on silence: one probe unanswered is no verdict', () => {
    expect(keyVerdict({ ...all('held'), refunds_write: 'inconclusive' })).toEqual({ verdict: 'inconclusive' });
  });

  it('puts an unknown key before its rights', () => {
    expect(keyVerdict({ ...all('missing'), coupons_write: 'unknown_key' })).toEqual({ verdict: 'unknown_key' });
  });
});
