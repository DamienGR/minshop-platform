import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { getProductByPublicId, getProductBySlug, type Product } from '../../features/products/db';
import {
  listVariants,
  getExtrasByPublicIds,
  type ProductVariant,
  type ProductExtra,
} from '../../features/products/variants';
import { chosenVariant } from '../../features/products/options';
import { parsePublicId } from '../../features/ids/publicId.ts';
import { listCustomFields } from '../../features/products/customFields';
import {
  checkCustomization,
  customizationSummary,
  readCustomValues,
  type CustomizationEntry,
  type CustomValues,
} from '../../features/products/customization';
import {
  claimOrderIdentity,
  deleteGuestAccessIfUnsettled,
} from '../../features/orders/guestAccess.ts';
import { chargedUnitPriceCents } from '../../features/cart/key';
import { saleContext } from '../../features/products/saleContext';
import { productImageUrl } from '../../features/products/image';
import { applySubmittedQuantities, readCart, resolveCart, writeCart } from '../../features/cart/cart';
import {
  getPaymentProvider,
  enabledMethods,
  defaultMethod,
  isMethodAvailable,
  type PaymentMethod,
  STRIPE_CHECKOUT_TTL_SECONDS,
  OPENNODE_CHECKOUT_TTL_SECONDS,
  RESERVATION_EXPIRY_GRACE_SECONDS,
  DEMO_CHECKOUT_TTL_SECONDS,
} from '../../features/payments';
import { getStoreSettings } from '../../features/settings/db';
import {
  allowedCountries,
  createConfigRatesCalculator,
  deliveryMethodOf,
  zoneHasCalendars,
  zoneHasInstructions,
  zoneHasLocalRates,
  zoneOffersRelay,
  type ShippingOption,
} from '../../features/shipping/calculator';
import { judgeSlot, slotDays, slotWindow } from '../../features/shipping/slots';
import { slotStillFree, takenSlots, type HeldSlot } from '../../features/shipping/slotStore';
import { shippingFor } from '../../features/shipping/effective';
import { shipmentWeightFor } from '../../features/shipping/lines';
import { asksRecipientPhone, plausiblePhone } from '../../features/shipping/recipient';
import { vaultReady } from '../../features/secrets/store';
import { boxtalConfigured } from '../../features/settings/availability';
import { stripeAllowedCountries, stripeSessionDestination } from '../../features/payments/stripeCountries.ts';
import { getConfig } from '../../config';
import { consentFor, isAcceptance, readTermsGate } from '../../features/legal/terms';
import { vatTerms } from '../../features/legal/vat';
import { AGE_FIELD, ageConfirmedAt, ageRefused, alcoholGate } from '../../features/legal/alcohol';
import { t } from '../../features/i18n';
import { countryName } from '../../features/shipping/countries';
import {
  reserveInventory,
  releaseInventoryReservation,
} from '../../features/orders/reservations';
import { reservationItems, type LineDraft } from '../../features/orders/reservationItems.ts';
import { purgeStockProductCache } from '../../features/cache/purge';
import { lifecycleActive } from '../../features/digitalDelivery/rollout.ts';
import { mintLightningOrder } from '../../features/payments/lightning-provider';
import { getLightningBackend } from '../../features/payments/lightning';
import { holdSeconds } from '../../features/payments/bankTransfer.ts';
import {
  ORDER_COMMENT_FIELD,
  ORDER_COMMENT_MAX_LENGTH,
  checkOrderComment,
} from '../../features/orders/comment.ts';
import type { StoreSettings } from '../../features/settings/db';
import {
  DISCOUNT_CODE_FIELD,
  settlesNothingDue,
  type AppliedDiscount,
} from '../../features/discounts/code.ts';
import { checkDiscountCode, discountStillHolds } from '../../features/discounts/db.ts';
import { writeAppliedCode } from '../../features/discounts/cookie.ts';
import { discountsOn } from '../../features/discounts/enabled';
import { GIFT_CARD_FIELD, type AppliedGiftCard } from '../../features/giftCards/card.ts';
import { discountableCents, judgeCodeFields } from '../../features/giftCards/codeField.ts';
import { writeAppliedCard } from '../../features/giftCards/cookie.ts';
import { checkGiftCard } from '../../features/giftCards/db.ts';
import { invoicingState } from '../../features/invoices/context';

export const prerender = false;

interface ShipTo {
  email: string;
  name: string;
  line1: string;
  line2: string | null;
  city: string;
  state: string | null;
  postal: string;
  country: string;
  /** Only when the shop asks for it (features/shipping/recipient.ts). */
  phone?: string;
}

/** Validate an agent-supplied `ship_to` object; null if incomplete/invalid. */
function parseShipTo(raw: unknown, askPhone: boolean): ShipTo | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const s = (k: string) => (typeof r[k] === 'string' ? (r[k] as string).trim() : '');
  const email = s('email');
  const name = s('name');
  const line1 = s('line1');
  const city = s('city');
  const postal = s('postal');
  const country = s('country').toUpperCase();
  const phone = s('phone');
  if (!/.+@.+\..+/.test(email) || !name || !line1 || !city || !postal || country.length !== 2) {
    return null;
  }
  if (askPhone && !plausiblePhone(phone)) return null;
  return {
    email,
    name,
    line1,
    line2: s('line2') || null,
    city,
    state: s('state') || null,
    postal,
    country,
    ...(askPhone && { phone }),
  };
}

const MAX_CHECKOUT_LINES = 50;
const MAX_JSON_BYTES = 64 * 1024;

/** One wording for the refusal, whether it comes back as a redirect or JSON. */
const TERMS_REFUSAL = t('checkout.error.terms');
/** The same, for a shop that sells alcohol and a box left unticked (ADR 0039). */
const AGE_REFUSAL = t('checkout.error.age');

function reservationTtlSeconds(method: PaymentMethod, settings: StoreSettings): number {
  if (method === 'demo') return DEMO_CHECKOUT_TTL_SECONDS;
  // A transfer takes days to arrive: the hold is the merchant's delay (ADR 0023).
  if (method === 'bank_transfer') return holdSeconds(settings.bankTransferDays);
  if (method === 'lightning') {
    return (
      getConfig().payments.lightning.invoiceExpiryMinutes * 60 +
      RESERVATION_EXPIRY_GRACE_SECONDS
    );
  }
  const providerTtl =
    method === 'opennode' ? OPENNODE_CHECKOUT_TTL_SECONDS : STRIPE_CHECKOUT_TTL_SECONDS;
  return providerTtl + RESERVATION_EXPIRY_GRACE_SECONDS;
}

// Open CORS so browser-based agents/tools can POST cross-origin.
const CHECKOUT_CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
};
// robots.txt lets agents read it (ticket #281); `noindex` keeps it out of
// search results.
const cjson = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'x-robots-tag': 'noindex', ...CHECKOUT_CORS },
  });

export const OPTIONS: APIRoute = () => new Response(null, { status: 204, headers: CHECKOUT_CORS });

// GET /api/checkout — discovery: which payment methods this store offers, so an
// agent can choose one to pass as { method } below.
export const GET: APIRoute = async () => {
  const settings = await getStoreSettings(env.DB);
  const methods = enabledMethods(settings);
  return cjson({
    available_methods: methods,
    default: methods[0],
    // Whether `comment` is read below, and its ceiling (ADR 0028).
    comment: settings.orderCommentEnabled ? { max_length: ORDER_COMMENT_MAX_LENGTH } : null,
    // Whether `discount_code` is read below (ADR 0033).
    discount_codes: discountsOn(settings),
    // Whether `confirm_age: true` is required below: the shop sells alcohol
    // (ADR 0039), and the buyer must have certified being 18 or over.
    age_confirmation: alcoholGate(getConfig().legal).required,
  });
};

// Creates a checkout session for either a single "Buy now" product (when
// product_id is posted) or the whole cart. Pricing + stock come from D1.
// JSON Content-Type → the programmatic (agent) path: returns { checkout_url }
// instead of a redirect. Form posts keep the existing browser flow below.
export const POST: APIRoute = async ({ request, cookies, url, redirect }) => {
  if ((request.headers.get('content-type') ?? '').includes('application/json')) {
    return handleJsonCheckout(request, url);
  }

  const form = await request.formData();
  const origin = url.origin;
  // Read first: the shop's calendar day prices the lines (ticket #316).
  const settings = await getStoreSettings(env.DB);
  const { today } = saleContext(settings);

  let lines: LineDraft[] = [];
  // Buy now's personalisation, carried on to /checkout when a rail goes there.
  let buyNowCustomValues: CustomValues = {};
  let cancelUrl = `${origin}/`;
  // Where to send the shopper if a stock check fails (cart, or the product).
  let errorPath = '/cart';

  // Forms submit prefixed public IDs only; numeric row IDs are never accepted.
  const productIdRaw = form.get('product_id');
  const productPublicId = parsePublicId(productIdRaw, 'product');
  if (productIdRaw != null && String(productIdRaw).trim() !== '' && !productPublicId) {
    return new Response('Invalid product id (expected a prod_… public ID).', { status: 400 });
  }
  if (productPublicId) {
    const product = await getProductByPublicId(env.DB, productPublicId);
    if (!product || !product.active) {
      return new Response('Product unavailable', { status: 404 });
    }
    // Express "Buy now" — resolve variant + extras right here so it checks out
    // WITHOUT the cart (works even when the cart is switched off).
    const variants = await listVariants(env.DB, product.id);
    let variant: ProductVariant | null = null;
    if (variants.length > 0) {
      variant = chosenVariant(variants, {
        variantId: parsePublicId(form.get('variant_id'), 'variant'),
        option1: form.get('option1')?.toString(),
        option2: form.get('option2')?.toString(),
      });
      if (!variant) {
        const label = product.variant_label || t('product.option');
        return redirect(
          `/products/${product.slug}?error=${encodeURIComponent(
            t('product.error.chooseOption', { option: label }),
          )}`,
          303,
        );
      }
    }
    const extraPublicIds = form
      .getAll('extra')
      .map((v) => parsePublicId(v, 'extra'))
      .filter((v): v is string => v !== null);
    const extras = extraPublicIds.length
      ? await getExtrasByPublicIds(env.DB, product.id, extraPublicIds)
      : [];
    // The personalisation text, posted from /express (never a query string:
    // a URL ends up in the platform's request logs, the buyer's text must not).
    const fields = await listCustomFields(env.DB, product.id);
    const custom = checkCustomization(fields, readCustomValues(fields, (name) => form.get(name)), extras);
    if (!custom.ok) {
      return redirect(`/products/${product.slug}?error=${encodeURIComponent(custom.error)}`, 303);
    }
    buyNowCustomValues = custom.values;
    lines = [
      {
        product,
        qty: 1,
        name:
          product.name +
          (variant ? ` — ${variant.label}` : '') +
          (extras.length ? ` (${extras.map((e) => e.label).join(', ')})` : ''),
        unitPriceCents: chargedUnitPriceCents(product, variant, extras, today),
        availableStock: variant ? variant.stock : product.stock,
        variantId: variant?.id ?? null,
        customization: custom.entries,
      },
    ];
    cancelUrl = `${origin}/products/${product.slug}?canceled=1`;
    errorPath = `/products/${product.slug}`;
  } else {
    // The cart page's quantity fields belong to this form: what the shopper
    // typed is what they buy, whether or not they pressed "update" first. Saved
    // too, so the address step and a canceled payment see the same cart.
    const cart = readCart(cookies);
    if (applySubmittedQuantities(cart, form)) writeCart(cookies, cart, url.protocol === 'https:');
    const { lines: cartLines } = await resolveCart(env.DB, cart, today);
    lines = cartLines.map((l) => ({
      product: l.product,
      qty: l.qty,
      // Compose a descriptive name: "Tee — Large (Gift wrap)".
      name:
        l.product.name +
        (l.variant ? ` — ${l.variant.label}` : '') +
        (l.extras.length ? ` (${l.extras.map((e) => e.label).join(', ')})` : ''),
      unitPriceCents: l.unitPriceCents,
      availableStock: l.availableStock,
      variantId: l.variant?.id ?? null,
      customization: l.customization,
    }));
    cancelUrl = `${origin}/cart?canceled=1`;
  }

  if (lines.length === 0) return redirect('/cart', 303);

  // Don't oversell — check the variant's stock (or the product's), not the base.
  const short = lines.find((l) => l.availableStock < l.qty);
  if (short) {
    const msg =
      short.availableStock <= 0
        ? t('checkout.error.soldOut', { produit: short.name })
        : t('checkout.error.onlyLeft', { count: short.availableStock, produit: short.name });
    return redirect(`${errorPath}?error=${encodeURIComponent(msg)}`, 303);
  }

  // The buyer picks a rail on the cart page (method buttons). An explicitly-chosen
  // real rail that isn't configured → setup instructions (the cart links there too,
  // this guards a crafted POST). Otherwise resolve to a usable method (demo always).
  const requestedRaw = String(form.get('method') ?? '').trim();
  const requested = requestedRaw as PaymentMethod;
  if (
    requestedRaw &&
    requestedRaw !== 'demo' &&
    (['stripe', 'lightning', 'opennode'] as string[]).includes(requestedRaw) &&
    !isMethodAvailable(requested, settings)
  ) {
    return redirect(`/payment-setup?method=${encodeURIComponent(requestedRaw)}`, 303);
  }
  const available = enabledMethods(settings);
  // No method enabled → no checkout. Bounce back to the cart (which says so).
  if (available.length === 0) return redirect('/cart', 303);

  // The buyer's comment (ADR 0028), judged before anything is held. The field
  // is `maxlength`-bound, so a browser seldom reaches the refusal, which names
  // the limit and never the text: the redirect is a URL, and URLs are logged.
  const comment = checkOrderComment(form.get(ORDER_COMMENT_FIELD), settings.orderCommentEnabled);
  if (!comment.ok) return redirect(`${errorPath}?error=${encodeURIComponent(comment.error)}`, 303);

  // The discount code (ADR 0033), judged on this basket before anything is
  // held. The field is the cart's and Buy now's, prefilled with the code the
  // buyer applied: what it holds when the button is pressed is what applies,
  // an emptied one included. A refusal comes back like a stock refusal.
  // The field takes a gift card's code too (ADR 0040), and a card applied in
  // the cart rides apart: judged here like the code, whatever « Codes promo »
  // says, against the articles alone for a code (never the cards sold).
  let discount: AppliedDiscount | null = null;
  let giftCard: AppliedGiftCard | null = null;
  if (form.has(DISCOUNT_CODE_FIELD) || form.has(GIFT_CARD_FIELD)) {
    const codes = await judgeCodeFields(env.DB, settings, {
      typed: form.get(DISCOUNT_CODE_FIELD),
      fieldPosted: form.has(DISCOUNT_CODE_FIELD),
      carriedCard: form.get(GIFT_CARD_FIELD),
      discountableCents: discountableCents(lines),
      currency: getConfig().currency,
      timeZone: settings.timeZone ?? getConfig().timeZone,
    });
    if (codes.error) return redirect(`${errorPath}?error=${encodeURIComponent(codes.error)}`, 303);
    discount = codes.discount;
    giftCard = codes.giftCard;
    if (!productPublicId) {
      const secure = url.protocol === 'https:';
      if (form.has(DISCOUNT_CODE_FIELD) && discountsOn(settings)) writeAppliedCode(cookies, discount?.code ?? '', secure);
      if (giftCard) writeAppliedCard(cookies, giftCard.code, secure);
    }
  }
  // Cart checkout passes an explicit method (the picker buttons). Express buy-now
  // passes none → use the store's default (available[0] — the default rail first).
  const selected: PaymentMethod =
    (available.includes(requested) ? requested : available[0]) ?? defaultMethod(settings);

  const cfg = getConfig();

  // Lightning + shipping enabled: we must collect the address before we can total
  // the order (zone-accurate shipping), so route to the own-checkout page. Carry the
  // buy-now product + variant/extras so it prices the same line. Stripe & OpenNode
  // collect/handle shipping on their own hosted page, so they continue below.
  const effectiveShipping = shippingFor(settings).config;
  // Digital-only baskets never collect an address or pay for delivery, whatever
  // the store's shipping setting says.
  const shipment = shipmentWeightFor(lines);
  const shippingApplies = effectiveShipping.enabled && shipment.shippingRequired;

  // Rails that cannot collect a destination on their own hosted page go through the
  // in-app step first: Lightning has no hosted page, OpenNode's ignores addresses,
  // and Demo has none. Without this, OpenNode charged no shipping at all and Demo
  // billed whichever rate sorted first — both silently wrong once a merchant can
  // edit rates. A bank transfer has no page but ours either (ADR 0023). Stripe
  // collects the address itself and continues below.
  const IN_APP_SHIPPING_RAILS = ['lightning', 'opennode', 'demo', 'bank_transfer'];
  // ...except where the destination's zone holds a relay rate: Stripe's page
  // offers a fixed list and no point, so a card payment goes through /checkout
  // too, which asks the address and phone once and hands Stripe the chosen rate
  // alone (ADR 0020; Damien, 2026-10-30). The cart's destination picks the zone.
  // The same goes for a zone with a rate whose instructions the buyer must read
  // before paying (ticket #237): Stripe's page shows a rate's name, nothing under it.
  // And for a zone with a rate limited to postal codes (ticket #317): Stripe's
  // list is fixed before the address is known, /checkout quotes the address's code.
  // And for a zone with a rate that has a calendar (ADR 0042): Stripe's page
  // cannot ask a day and a slot, /checkout does.
  const cartCountry =
    String(form.get('country') ?? '').trim().toUpperCase() || allowedCountries(effectiveShipping)[0] || '*';
  const cardThroughCheckout =
    selected === 'stripe' &&
    ((cfg.features.relayPoints &&
      boxtalConfigured(settings.configuredSecrets, vaultReady()) &&
      zoneOffersRelay(effectiveShipping, cartCountry)) ||
      zoneHasInstructions(effectiveShipping, cartCountry) ||
      zoneHasLocalRates(effectiveShipping, cartCountry) ||
      zoneHasCalendars(effectiveShipping, cartCountry));
  // A basket that ships nothing goes there too while the shop issues invoices
  // (ADR 0036), on the rails whose own page asks no billing address: /checkout
  // asks it, and places the order from that step. Stripe's page asks its own,
  // and the demo is never invoiced.
  const billedThroughCheckout =
    !shippingApplies &&
    ['lightning', 'opennode', 'bank_transfer'].includes(selected) &&
    invoicingState(settings) === 'in_service';
  // And a basket a gift card pays (ADR 0040): what it pays depends on the
  // delivery, which /checkout knows before any rail is called, and an order
  // the card pays in full is placed there without one.
  if (
    ((IN_APP_SHIPPING_RAILS.includes(selected) || cardThroughCheckout) && shippingApplies) ||
    billedThroughCheckout ||
    giftCard
  ) {
    const params = new URLSearchParams({ method: selected });
    if (cardThroughCheckout && cartCountry !== '*') params.set('country', cartCountry);
    if (productPublicId) {
      params.set('product_id', productPublicId);
      const vid = parsePublicId(form.get('variant_id'), 'variant');
      if (vid) params.set('variant_id', vid);
      for (const ex of form.getAll('extra')) {
        const xid = parsePublicId(ex, 'extra');
        if (xid) params.append('extra', xid);
      }
    }
    // The terms box the shopper ticked on the cart rides along. /checkout ticks
    // its own with it — and the demo rail, which submits that page by itself,
    // used to refuse the order for want of an acceptance given one click
    // earlier. It is a pre-tick, not a pass: the form that places a Lightning
    // or OpenNode order still posts the box, and /checkout refuses without it.
    if (isAcceptance(form.get('accept_terms'))) params.set('accept_terms', '1');
    // The age box rides the same way, a pre-tick /checkout asks again (ADR 0039).
    if (isAcceptance(form.get(AGE_FIELD))) params.set(AGE_FIELD, '1');
    // A personalised Buy now cannot put the buyer's text in that URL (request
    // logs keep URLs), nor can a comment. A 307 has the browser post this same
    // body to /checkout, `custom:` fields and the comment included; `hop=start`
    // tells /checkout it is the first view of the address step, not an address
    // being submitted.
    // A discount code rides the same way: a gift card's code is money.
    if (Object.keys(buyNowCustomValues).length > 0 || comment.value || discount || giftCard) {
      params.set('hop', 'start');
      return new Response(null, { status: 307, headers: { location: `/checkout?${params}` } });
    }
    return redirect(`/checkout?${params}`, 303);
  }

  const provider = await getPaymentProvider(selected);
  // Single store currency: charge every line in it (Stripe can't mix currencies
  // in one session). New products already default to this; legacy rows are coerced.
  const storeCurrency = cfg.currency;

  // Shipping (when enabled): rates come from the shared zone calculator. Stripe
  // Checkout shows a STATIC list (it collects the address itself, after this), so
  // it gets the primary zone's options; zone-accurate per-address shipping is the
  // own-checkout (Lightning) path's job — Stripe can't recompute mid-session.
  const subtotalCents = lines.reduce((s, l) => s + l.unitPriceCents * l.qty, 0);
  const shipCalc = createConfigRatesCalculator(effectiveShipping);
  // The shopper pre-selects a destination on the cart (defaulted, editable), so
  // Stripe gets that zone's rates instead of always the first zone's. Stripe still
  // collects + confirms the full address on its page; this just sets which rates
  // it shows. Falls back to the first zone's country (e.g. buy-now, no selector).
  const countryField = form.get('country');
  const selectedCountry = countryField == null ? null : String(countryField).trim().toUpperCase();
  // Nullable on purpose: an invented fallback (say 'US' for a CU-only store)
  // would fail later as "we don't ship to US" — true but useless. The absence of
  // ANY Stripe-supported configured country is its own, configuration-level
  // problem and gets named as such before quoting or reserving.
  const stripeFallbackCountry =
    stripeAllowedCountries(shipCalc.allowedCountries(), shipCalc.hasCatchAll())[0] ?? null;
  // Absent → the supported fallback. PRESENT → taken as supplied, even when
  // malformed: stripeSessionDestination rejects anything that is not a real
  // alpha-2 code, so 'USA' becomes a refusal, not a silent quote for a
  // destination the shopper never chose. (Empty string counts as absent — that
  // is a selector that submitted nothing, not a chosen value.)
  const shipCountry = selectedCountry ? selectedCountry : stripeFallbackCountry;
  if (shippingApplies && shipCountry == null) {
    return redirect(
      `${errorPath}?error=${encodeURIComponent(t('checkout.error.noStripeDestination'))}`,
      303,
    );
  }
  const quote = shippingApplies && shipCountry != null
    ? shipCalc.quoteFor({
        subtotalCents,
        country: shipCountry,
        itemWeightGrams: shipment.itemWeightGrams,
        missingWeight: shipment.missingWeight,
      })
    : null;
  // No options for a REQUIRED shipment blocks the order — sending Stripe an empty
  // option list (or an empty allowed_countries) is an API error, not "no shipping".
  if (quote && quote.options.length === 0) {
    const missing = quote.omitted.some((o) => o.reason === 'missing_weight');
    if (missing) {
      console.error(
        JSON.stringify({
          event: 'shipping_quote_blocked',
          reason: 'missing_weight',
          country: shipCountry,
          products: quote.missingWeight.map(
            (m) => lines.find((l) => l.product.id === m.productId)?.product.public_id ?? m.name,
          ),
        }),
      );
    }
    return redirect(
      `${errorPath}?error=${encodeURIComponent(
        missing
          ? t('checkout.error.missingWeight')
          : quote.omitted.some((o) => o.reason === 'overweight')
            ? t('checkout.error.overweight')
            : t('checkout.error.noShippingToCountry', { pays: countryName(shipCountry) }),
      )}`,
      303,
    );
  }
  // The session collects an address ONLY for the country the rates were priced
  // against. Any wider list lets the shopper keep a cheap zone's rate while
  // entering an address in an expensive one; a crafted country in the POST is
  // refused here, before inventory is reserved.
  const sessionCountries =
    quote && shipCountry
      ? stripeSessionDestination(shipCountry, shipCalc.allowedCountries(), shipCalc.hasCatchAll())
      : null;
  if (quote && !sessionCountries) {
    return redirect(
      `${errorPath}?error=${encodeURIComponent(
        t('checkout.error.noCardShippingToCountry', { pays: countryName(shipCountry) }),
      )}`,
      303,
    );
  }
  const shipping =
    quote && sessionCountries
      ? {
          addressCountries: sessionCountries,
          hasCatchAll: false,
          options: quote.options,
          shipmentWeightGrams: quote.shipmentWeightGrams,
          collectPhone: asksRecipientPhone(settings.configuredSecrets, vaultReady()),
        }
      : undefined;

  // Claim the order's public identity + guest credential BEFORE provider
  // handoff: the ord_ id ties reservation → pending payment → settled order,
  // and the access token is the only thing guest URLs carry. success_url points
  // at /order/<token>; the webhook stores the ord_ id on the order.
  // Refused BEFORE the identity claim and the stock hold: a checkout that
  // cannot legally complete must not take inventory off the shelf. The rails
  // that route through /checkout first were redirected above, so they are
  // asked for the acceptance there, on the form that actually places the order.
  const terms = await readTermsGate(env.DB, cfg.legal);
  const accepted = isAcceptance(form.get('accept_terms'));
  if (terms.required && !accepted) {
    return redirect(`${errorPath}?error=${encodeURIComponent(TERMS_REFUSAL)}`, 303);
  }
  const age = alcoholGate(cfg.legal);
  const ageGiven = isAcceptance(form.get(AGE_FIELD));
  if (ageRefused(age, ageGiven)) {
    return redirect(`${errorPath}?error=${encodeURIComponent(AGE_REFUSAL)}`, 303);
  }
  // A basket a code pays in full, on a rail that cannot take nothing (no
  // invoice of 0 sat, no transfer of 0 €). Only an unshipped basket gets
  // here on those rails; a shipped one is judged on /checkout, with its rate.
  if (discount && !settlesNothingDue(selected) && subtotalCents - discount.amountCents <= 0) {
    return redirect(`${errorPath}?error=${encodeURIComponent(t('discount.error.nothingToPay'))}`, 303);
  }

  const { publicId, accessToken } = await claimOrderIdentity(env.DB);
  const items = reservationItems(lines);
  const reserved = await reserveInventory(
    env.DB,
    publicId,
    items,
    reservationTtlSeconds(selected, settings),
    selected,
    purgeStockProductCache,
    undefined,
    consentFor(terms, accepted),
    vatTerms(cfg.legal),
    null,
    null,
    comment.value,
    discount,
    null,
    ageConfirmedAt(age, ageGiven),
  );
  if (!reserved) {
    await deleteGuestAccessIfUnsettled(env.DB, publicId);
    const codeGone = discount != null && !(await discountStillHolds(env.DB, discount.id));
    return redirect(
      `${errorPath}?error=${encodeURIComponent(t(codeGone ? 'discount.error.gone' : 'checkout.error.stockGone'))}`,
      303,
    );
  }

  let checkoutUrl: string;
  try {
    const result = await provider.createCheckout({
      lineItems: lines.map((l) => ({
        name: l.name,
        amountCents: l.unitPriceCents,
        currency: storeCurrency,
        quantity: l.qty,
        // Same image/placeholder resolution as the storefront, made absolute so
        // Stripe can fetch it (won't render from localhost).
        imageUrl: new URL(productImageUrl(l.product.image_key, cfg.images.baseUrl), origin).href,
        description: customizationSummary(l.customization),
      })),
      successUrl: `${origin}/order/${accessToken}`,
      // Returning from a hosted checkout does not make that session unpayable,
      // so inventory remains held until its verified expiry/failure webhook.
      cancelUrl,
      shipping,
      ...(discount && { discount: { code: discount.code, amountCents: discount.amountCents } }),
      automaticTax: settings.taxEnabled ?? cfg.tax.enabled,
      orderItemsJson: JSON.stringify(
        lines.map((l) => ({ id: l.product.id, q: l.qty, n: l.name, p: l.unitPriceCents, v: l.variantId })),
      ),
      // Provider metadata stays bounded (and NEVER carries the access token);
      // the cart snapshot is held in D1.
      metadata: {
        public_id: publicId,
        reservation_id: publicId,
      },
      accessToken,
    });
    checkoutUrl = result.url;
  } catch (error) {
    // Compensate the whole claim: stock hold AND the guest credential.
    await releaseInventoryReservation(env.DB, publicId, purgeStockProductCache);
    await deleteGuestAccessIfUnsettled(env.DB, publicId);
    throw error;
  }

  return Response.redirect(checkoutUrl, 303);
};

/**
 * Programmatic checkout for agents/tools. Body:
 *   { items: [{ product_id, quantity, variant_id?, extra_ids?: string[],
 *               customization?: { "cfld_…": string } }], method?, comment?,
 *     discount_code? }
 * `comment` is the buyer's message on the order (ADR 0028), read only where
 * the shop takes one (GET says so, with its ceiling) and refused elsewhere.
 * `discount_code` is a code from Admin → Codes promo (ADR 0033), judged on the
 * lines like the cart's and refused (400) where the shop takes none.
 * `product_id` is the prefixed public ID (`prod_…`) from the catalog; `slug` is
 * accepted as a documented convenience selector. `variant_id` (`var_…`) is
 * required for products that have a variant group; `extra_ids` (`xtra_…`) are
 * optional add-ons — all from the catalog (GET /api/products/:slug), whose
 * `customization_fields` say what `customization` must answer (a field with an
 * `extra_id` is asked only when that extra is in `extra_ids`). Numeric
 * row IDs and the legacy numeric `extras` array are rejected with 400.
 * Resolves selectors → priced lines (variant/extra-aware), validates stock,
 * creates a hosted checkout session, and returns { checkout_url } as JSON — the
 * agent hands that URL to the human to pay (honest given agentic-payment
 * standards aren't settled). Reuses the same createCheckout() as the browser
 * flow, so shipping/tax/discounts behave the same.
 */
async function handleJsonCheckout(request: Request, url: URL): Promise<Response> {
  const origin = url.origin;

  // Early reject on the declared size, then enforce the cap on the bytes we
  // actually read — a missing/lying content-length header can't slip past.
  const declaredLength = Number(request.headers.get('content-length') ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BYTES) {
    return cjson({ error: 'Checkout body is too large.' }, 413);
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return cjson({ error: 'Invalid request body.' }, 400);
  }
  if (new TextEncoder().encode(raw).length > MAX_JSON_BYTES) {
    return cjson({ error: 'Checkout body is too large.' }, 413);
  }

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return cjson({ error: 'Invalid JSON body.' }, 400);
  }
  const rawItems = (body as { items?: unknown })?.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    return cjson({ error: 'Body must be { "items": [{ "product_id": "prod_…", "quantity": number }] }.' }, 400);
  }
  if (rawItems.length > MAX_CHECKOUT_LINES) {
    return cjson({ error: `A checkout can contain at most ${MAX_CHECKOUT_LINES} lines.` }, 400);
  }

  // Optional { method } selects the rail; default = the store's default (first
  // available). Must be one the store actually offers.
  const jsonSettings = await getStoreSettings(env.DB);
  const available = enabledMethods(jsonSettings);
  if (available.length === 0) {
    return cjson({ error: 'This store is not accepting payments right now.' }, 503);
  }
  const requested =
    typeof (body as { method?: unknown }).method === 'string'
      ? ((body as { method: string }).method.trim() as PaymentMethod)
      : undefined;
  if (requested && !available.includes(requested)) {
    return cjson({ error: `Unsupported payment method "${requested}".`, available_methods: available }, 400);
  }
  const method: PaymentMethod = requested ?? available[0] ?? defaultMethod(jsonSettings);

  const cfg = getConfig();

  // Same gate as the browser form, refused with a machine-readable body rather
  // than a redirect. An agent placing an order is a buyer like any other: it
  // has to say it accepts the terms, and the order records which version.
  const jsonTerms = await readTermsGate(env.DB, cfg.legal);
  const jsonAccepted = isAcceptance((body as { accept_terms?: unknown }).accept_terms);
  if (jsonTerms.required && !jsonAccepted) {
    return cjson(
      {
        error: TERMS_REFUSAL,
        terms_url: new URL(jsonTerms.href, origin).href,
        terms_version: jsonTerms.version,
      },
      400,
    );
  }
  // An agent buying on a shop that sells alcohol says the buyer certified
  // being of age, as it says the terms were accepted (ADR 0039).
  const jsonAge = alcoholGate(cfg.legal);
  const jsonAgeGiven = isAcceptance((body as { confirm_age?: unknown }).confirm_age);
  if (ageRefused(jsonAge, jsonAgeGiven)) {
    return cjson({ error: AGE_REFUSAL, reason: 'age_confirmation' }, 400);
  }

  // The buyer's comment (ADR 0028). Sent to a shop that takes none, it is
  // refused rather than dropped: the merchant would never read what the agent
  // was asked to pass on, an embroidered first name included.
  const rawComment = (body as { comment?: unknown }).comment;
  if (rawComment !== undefined && rawComment !== null && typeof rawComment !== 'string') {
    return cjson({ error: '"comment" must be a string.' }, 400);
  }
  if (typeof rawComment === 'string' && rawComment.trim() !== '' && !jsonSettings.orderCommentEnabled) {
    return cjson({ error: 'This store does not take an order comment.' }, 400);
  }
  const jsonComment = checkOrderComment(rawComment, jsonSettings.orderCommentEnabled);
  if (!jsonComment.ok) {
    return cjson({ error: jsonComment.error, comment_max_length: ORDER_COMMENT_MAX_LENGTH }, 400);
  }

  const effectiveShipping = shippingFor(jsonSettings).config;
  // The carrier's phone, asked as the browser checkout asks it (features/shipping/recipient.ts).
  const askPhone = asksRecipientPhone(jsonSettings.configuredSecrets, vaultReady());

  // Resolve each { product_id | slug, quantity, variant_id?, extra_ids? } → a
  // priced line, validating active + variant choice + stock. All identifiers
  // are prefixed public IDs from the catalog (GET /api/products/:slug); numeric
  // row IDs are never accepted.
  interface AgentLine extends LineDraft {
    variant: ProductVariant | null;
    extras: ProductExtra[];
    customization: CustomizationEntry[];
  }
  const lines: AgentLine[] = [];
  for (const raw of rawItems) {
    const r = raw as {
      product_id?: unknown;
      slug?: unknown;
      quantity?: unknown;
      variant_id?: unknown;
      extra_ids?: unknown;
      extras?: unknown;
      customization?: unknown;
    };
    // The legacy numeric `extras` array is rejected outright, not silently read.
    if (r.extras !== undefined) {
      return cjson(
        { error: 'The numeric "extras" array is no longer accepted; pass "extra_ids": ["xtra_…"].' },
        400,
      );
    }
    const qty = Number(r.quantity);

    // Product selector: prefixed public ID (canonical) or slug (convenience).
    let product: Product | null = null;
    let selector = '';
    if (r.product_id !== undefined) {
      const pid = parsePublicId(r.product_id, 'product');
      if (!pid) {
        return cjson(
          { error: 'Each "product_id" must be a prefixed public ID ("prod_…") — numeric IDs are not accepted.' },
          400,
        );
      }
      selector = pid;
      product = await getProductByPublicId(env.DB, pid);
    } else {
      const slug = typeof r.slug === 'string' ? r.slug.trim() : '';
      if (!slug) return cjson({ error: 'Each item needs a "product_id" (or "slug").' }, 400);
      selector = slug;
      product = await getProductBySlug(env.DB, slug);
    }
    if (!Number.isInteger(qty) || qty < 1) return cjson({ error: `Invalid quantity for "${selector}".` }, 400);
    if (!product || !product.active) return cjson({ error: `Product not found: ${selector}` }, 404);
    const slug = product.slug;

    // Variant: required when the product has any. Validate it belongs + is active.
    const variants = await listVariants(env.DB, product.id);
    let variant: ProductVariant | null = null;
    if (variants.length > 0) {
      if (r.variant_id !== undefined && typeof r.variant_id !== 'string') {
        return cjson(
          { error: `"variant_id" must be a prefixed public ID ("var_…") — numeric IDs are not accepted.` },
          400,
        );
      }
      const wanted = parsePublicId(r.variant_id, 'variant');
      variant = wanted ? (variants.find((v) => v.public_id === wanted) ?? null) : null;
      if (!variant) {
        return cjson(
          {
            error: `"${slug}" requires a valid "variant_id" (${product.variant_label || 'option'}).`,
            product_id: product.public_id,
            slug,
            variants: variants.map((v) => ({ id: v.public_id, label: v.label, in_stock: v.stock > 0 })),
          },
          400,
        );
      }
    }

    // Extras: keep the valid, active add-ons that belong to the product.
    let extras: ProductExtra[] = [];
    if (r.extra_ids !== undefined) {
      if (!Array.isArray(r.extra_ids)) {
        return cjson({ error: '"extra_ids" must be an array of "xtra_…" public IDs.' }, 400);
      }
      const wantExtras: string[] = [];
      for (const x of r.extra_ids) {
        const xid = parsePublicId(x, 'extra');
        if (!xid) {
          return cjson(
            { error: 'Every "extra_ids" entry must be a prefixed public ID ("xtra_…") — numeric IDs are not accepted.' },
            400,
          );
        }
        wantExtras.push(xid);
      }
      extras = wantExtras.length ? await getExtrasByPublicIds(env.DB, product.id, wantExtras) : [];
    }

    // Personalisation: an object of `cfld_…` → text, judged as the product
    // page's form is. Anything else is refused rather than read as "none".
    if (
      r.customization !== undefined &&
      (r.customization === null ||
        typeof r.customization !== 'object' ||
        Array.isArray(r.customization) ||
        Object.values(r.customization as Record<string, unknown>).some((v) => typeof v !== 'string'))
    ) {
      return cjson({ error: '"customization" must be an object of "cfld_…": string.' }, 400);
    }
    const fields = await listCustomFields(env.DB, product.id);
    const custom = checkCustomization(fields, (r.customization as CustomValues | undefined) ?? {}, extras);
    if (!custom.ok) {
      return cjson(
        {
          error: custom.error,
          product_id: product.public_id,
          slug,
          customization_fields: fields.map((f) => ({
            id: f.public_id,
            label: f.label,
            help: f.help_text,
            max_length: f.max_length,
            required: f.required === 1,
            extra_id: f.extra_public_id,
          })),
        },
        400,
      );
    }

    const availableStock = variant ? variant.stock : product.stock;
    if (availableStock < qty) {
      const label = variant ? `${product.name} — ${variant.label}` : product.name;
      return cjson(
        {
          error: availableStock <= 0 ? `${label} is sold out.` : `Only ${availableStock} of ${label} in stock.`,
          product_id: product.public_id,
          slug,
          available: availableStock,
        },
        409,
      );
    }

    lines.push({
      product,
      qty,
      name:
        product.name +
        (variant ? ` — ${variant.label}` : '') +
        (extras.length ? ` (${extras.map((e) => e.label).join(', ')})` : ''),
      unitPriceCents: chargedUnitPriceCents(product, variant, extras, saleContext(jsonSettings).today),
      availableStock,
      variantId: variant?.id ?? null,
      variant,
      extras,
      customization: custom.entries,
    });
  }

  const storeCurrency = cfg.currency;
  const subtotalCents = lines.reduce((s, l) => s + l.unitPriceCents * l.qty, 0);

  // The discount code (ADR 0033), judged on these lines like the cart's.
  // Sent to a shop that takes none, it is refused rather than dropped: the
  // agent would report a price the shop never agreed to.
  const rawCode = (body as { discount_code?: unknown }).discount_code;
  if (rawCode !== undefined && rawCode !== null && typeof rawCode !== 'string') {
    return cjson({ error: '"discount_code" must be a string.' }, 400);
  }
  let discount: AppliedDiscount | null = null;
  if (typeof rawCode === 'string' && rawCode.trim() !== '') {
    // A gift card (ADR 0040) is spent on the shop's own /checkout, which
    // knows the delivery before it splits the payment: this API says so
    // rather than read the card as an unknown code.
    if (await checkGiftCard(env.DB, rawCode, { timeZone: jsonSettings.timeZone ?? cfg.timeZone })) {
      return cjson(
        { error: "Gift cards are spent on the store's own checkout page, not through this API.", reason: 'gift_card' },
        400,
      );
    }
    if (!discountsOn(jsonSettings)) {
      return cjson({ error: 'This store does not take discount codes.', reason: 'discount_code' }, 400);
    }
    const judged = await checkDiscountCode(env.DB, rawCode, {
      // The articles alone: a code never applies to the gift cards sold.
      subtotalCents: discountableCents(lines),
      currency: storeCurrency,
      timeZone: jsonSettings.timeZone ?? cfg.timeZone,
    });
    if (judged && !judged.ok) return cjson({ error: judged.message, reason: 'discount_code' }, 400);
    discount = judged?.discount ?? null;
  }
  const discountCents = discount?.amountCents ?? 0;
  const codeRefused = async (): Promise<boolean> =>
    discount != null && !(await discountStillHolds(env.DB, discount.id));
  const discountEcho = discount ? { discount: { code: discount.code, amount_cents: discount.amountCents } } : {};

  const shipCalc = createConfigRatesCalculator(effectiveShipping);
  const stripeFallbackCountry =
    stripeAllowedCountries(shipCalc.allowedCountries(), shipCalc.hasCatchAll())[0] ?? null;
  // Weight comes from the D1 rows resolved above; a request body never supplies it.
  const shipment = shipmentWeightFor(lines);
  const shippingOn = effectiveShipping.enabled && shipment.shippingRequired;
  // Stripe's hosted quote has no address yet, so a rate limited to postal
  // codes stays out of it (ticket #317); an in-app rail quotes its ship_to's.
  // A rate with a calendar (ADR 0042) likewise: an in-app rail passes the slot
  // as `fulfillment_slot`, Stripe's page has nowhere to ask it.
  const quoteFor = (country: string, postalCode?: string) =>
    shipCalc.quoteFor({
      subtotalCents,
      country,
      itemWeightGrams: shipment.itemWeightGrams,
      missingWeight: shipment.missingWeight,
      ...(postalCode && { postalCode, slots: true }),
    });
  /** 422 with a reason an agent can act on, from the same quote the browser uses. */
  const productByRowId = new Map(lines.map((l) => [l.product.id, l.product]));
  const shippingProblem = (country: string, quote: ReturnType<typeof quoteFor>, postalCode?: string) => {
    if (quote.omitted.some((o) => o.reason === 'missing_weight')) {
      console.error(
        JSON.stringify({
          event: 'shipping_quote_blocked',
          reason: 'missing_weight',
          country: country.toUpperCase(),
          products: quote.missingWeight.map(
            (m) => productByRowId.get(m.productId)?.public_id ?? m.name,
          ),
        }),
      );
      return cjson(
        {
          error: 'Shipping cannot be calculated: some items have no shipping weight recorded.',
          reason: 'missing_weight',
          items: quote.missingWeight.map((m) => ({
            product_id: productByRowId.get(m.productId)?.public_id ?? null,
            slug: productByRowId.get(m.productId)?.slug ?? null,
            name: m.name,
          })),
        },
        422,
      );
    }
    if (quote.omitted.some((o) => o.reason === 'overweight')) {
      return cjson(
        {
          error: 'This order is too heavy for the available shipping services.',
          reason: 'overweight',
          shipment_weight_grams: quote.shipmentWeightGrams,
        },
        422,
      );
    }
    if (!postalCode && quote.omitted.some((o) => o.reason === 'calendar')) {
      return cjson(
        {
          error: `Delivery to ${country.toUpperCase()} is booked on a day and slot, which Stripe checkout cannot ask: use an in-app method with "ship_to" and "fulfillment_slot".`,
          reason: 'calendar',
        },
        422,
      );
    }
    if (postalCode && quote.omitted.some((o) => o.reason === 'postal_code')) {
      return cjson(
        { error: `This store does not deliver to postal code ${postalCode} in ${country.toUpperCase()}.`, reason: 'postal_code' },
        422,
      );
    }
    return cjson(
      { error: `This store does not ship to ${country.toUpperCase()}.`, reason: 'destination' },
      422,
    );
  };
  // The static preflight prices the FIRST configured country, which only Stripe
  // needs (its hosted page takes a fixed list before knowing the address). The
  // in-app rails must be judged solely on the ship_to they submit — quoting the
  // first zone here rejected orders that their own destination could serve.
  // Agents may choose the destination the Stripe session is priced for; without
  // one the first Stripe-supported configured country is used.
  // Absent/undefined → the supported fallback. Present in ANY other form — a
  // string of the wrong shape, a number, null — is a claim about the destination
  // and must be judged, not silently replaced with a different country.
  const shipCountryRaw = (body as { ship_country?: unknown }).ship_country;
  if (shipCountryRaw !== undefined && typeof shipCountryRaw !== 'string') {
    return cjson(
      { error: '"ship_country" must be an ISO 3166-1 alpha-2 string.', reason: 'destination' },
      422,
    );
  }
  const stripeCountry =
    shipCountryRaw === undefined ? stripeFallbackCountry : shipCountryRaw.trim().toUpperCase();
  if (shippingOn && method === 'stripe' && stripeCountry == null) {
    return cjson(
      {
        error:
          'None of the configured shipping destinations are supported by Stripe checkout. Pass "ship_country" or use another payment method.',
        reason: 'destination',
      },
      422,
    );
  }
  const hostedQuote =
    shippingOn && method === 'stripe' && stripeCountry != null ? quoteFor(stripeCountry) : null;
  if (hostedQuote && hostedQuote.options.length === 0) {
    return shippingProblem(stripeCountry ?? '', hostedQuote);
  }
  // Narrow the session to the quoted country (see the form path): a wider list
  // would let the payer keep this zone's rate while shipping to another.
  const sessionCountries =
    hostedQuote && stripeCountry
      ? stripeSessionDestination(stripeCountry, shipCalc.allowedCountries(), shipCalc.hasCatchAll())
      : null;
  if (hostedQuote && !sessionCountries) {
    return cjson(
      {
        error: `Stripe checkout cannot collect an address in ${stripeCountry}.`,
        reason: 'destination',
      },
      422,
    );
  }
  const shipping =
    hostedQuote && sessionCountries
      ? {
          addressCountries: sessionCountries,
          hasCatchAll: false,
          options: hostedQuote.options,
          shipmentWeightGrams: hostedQuote.shipmentWeightGrams,
          collectPhone: askPhone,
        }
      : undefined;

  // The JSON API has no interactive step, so every rail that cannot collect an
  // address on a hosted page takes it as `ship_to` here: the agent supplies the
  // address, we price THAT country, and the chosen rate travels with the charge.
  // Without this, OpenNode and Demo reached their adapters with an unselected list
  // and charged nothing for shipping.
  const IN_APP_JSON_RAILS = ['lightning', 'opennode', 'demo', 'bank_transfer'];
  const needsShipTo = shippingOn && IN_APP_JSON_RAILS.includes(method);
  let shipTo: ReturnType<typeof parseShipTo> = null;
  let chosen: ShippingOption | undefined;
  let inAppQuote: ReturnType<typeof quoteFor> | null = null;

  if (needsShipTo) {
    shipTo = parseShipTo((body as { ship_to?: unknown }).ship_to, askPhone);
    if (!shipTo) {
      return cjson(
        {
          error: `A shipped ${method} order needs a "ship_to" address: { email, name, line1, city, postal, country${askPhone ? ', phone' : ''} }.`,
          available_methods: available,
        },
        400,
      );
    }
    inAppQuote = quoteFor(shipTo.country, shipTo.postal);
    const shipOptions = inAppQuote.options;
    if (shipOptions.length === 0) return shippingProblem(shipTo.country, inAppQuote, shipTo.postal);
    const wantLabel =
      typeof (body as { shipping_label?: unknown }).shipping_label === 'string'
        ? (body as { shipping_label: string }).shipping_label
        : null;
    chosen = wantLabel ? shipOptions.find((o) => o.label === wantLabel) : shipOptions[0];
    if (!chosen) {
      return cjson(
        {
          error: `Unknown shipping_label "${wantLabel}".`,
          shipping_options: shipOptions.map((o) => ({
            label: o.label,
            amount_cents: o.amountCents,
            ...(o.instructions && { instructions: o.instructions }),
            ...(o.calendar && { fulfillment_slot_required: true }),
          })),
        },
        400,
      );
    }
  }

  // A rate with a calendar needs its day and slot (ADR 0042), judged here
  // against the places taken now, before any stock is held; the reservation
  // counts the places again in the statement that takes the stock.
  let heldSlot: HeldSlot | null = null;
  if (chosen?.calendar) {
    const calendar = chosen.calendar;
    const clock = { now: Date.now(), timeZone: jsonSettings.timeZone ?? cfg.timeZone };
    const window = slotWindow(calendar, clock);
    const taken =
      calendar.perSlot === null ? new Map<string, number>() : await takenSlots(env.DB, chosen.label, window.first, window.last);
    const freeSlots = () =>
      slotDays(calendar, { ...clock, taken })
        .flatMap((d) => d.slots)
        .filter((s) => !s.full)
        .slice(0, 50)
        .map((s) => s.key);
    const posted = (body as { fulfillment_slot?: unknown }).fulfillment_slot;
    if (typeof posted !== 'string' || !posted.trim()) {
      return cjson(
        {
          error: `The rate "${chosen.label}" is booked on a day and slot: pass "fulfillment_slot" as "YYYY-MM-DD HH:MM-HH:MM".`,
          reason: 'fulfillment_slot',
          fulfillment_slots: freeSlots(),
        },
        400,
      );
    }
    const judged = judgeSlot(calendar, posted.trim(), { ...clock, taken });
    if (!judged.ok) {
      return cjson(
        {
          error: `This slot cannot be booked (${judged.reason}).`,
          reason: 'fulfillment_slot',
          slot_refusal: judged.reason,
          fulfillment_slots: freeSlots(),
        },
        judged.reason === 'full' ? 409 : 400,
      );
    }
    heldSlot = { rate: chosen.label, day: judged.slot.day, range: judged.slot.range, perSlot: calendar.perSlot };
  }
  /** A reservation refused because its slot filled meanwhile, not its stock. */
  const slotGone = async (): Promise<boolean> => heldSlot != null && !(await slotStillFree(env.DB, heldSlot));

  // A basket the code pays in full, on a rail that cannot take nothing.
  if (discount && !settlesNothingDue(method) && subtotalCents - discountCents + (chosen?.amountCents ?? 0) <= 0) {
    return cjson({ error: t('discount.error.nothingToPay'), reason: 'discount_code', available_methods: available }, 400);
  }

  if (method === 'lightning' && shippingOn && shipTo && chosen && inAppQuote) {
    const { publicId: lnPublicId, accessToken: lnAccessToken } = await claimOrderIdentity(env.DB);
    const lnReserved = await reserveInventory(
      env.DB,
      lnPublicId,
      reservationItems(lines),
      reservationTtlSeconds('lightning', jsonSettings),
      'lightning',
      purgeStockProductCache,
      undefined,
      consentFor(jsonTerms, jsonAccepted),
      vatTerms(cfg.legal),
      null,
      null,
      jsonComment.value,
      discount,
      null,
      ageConfirmedAt(jsonAge, jsonAgeGiven),
      heldSlot,
    );
    if (!lnReserved) {
      await deleteGuestAccessIfUnsettled(env.DB, lnPublicId);
      if (await codeRefused()) return cjson({ error: t('discount.error.gone'), reason: 'discount_code' }, 409);
      if (await slotGone()) return cjson({ error: 'This slot just filled up.', reason: 'fulfillment_slot', slot_refusal: 'full' }, 409);
      return cjson({ error: 'Some inventory just sold out. Refresh the catalog and retry.' }, 409);
    }
    try {
      const minted = await mintLightningOrder(env.DB, await getLightningBackend(), {
        origin,
        publicId: lnPublicId,
        accessToken: lnAccessToken,
        currency: storeCurrency,
        subtotalCents,
        discountCents,
        shippingCents: chosen.amountCents,
        shippingLabel: chosen.label,
        shippingInstructions: chosen.instructions ?? null,
        shippingWeightGrams: inAppQuote.shipmentWeightGrams,
        deliveryMethod: deliveryMethodOf(chosen),
        itemsJson: JSON.stringify(
          lines.map((l) => ({ id: l.product.id, v: l.variantId, q: l.qty, n: l.name, p: l.unitPriceCents })),
        ),
        email: shipTo.email,
        shippingAddress: {
          name: shipTo.name,
          line1: shipTo.line1,
          line2: shipTo.line2,
          city: shipTo.city,
          state: shipTo.state,
          postal: shipTo.postal,
          country: shipTo.country,
          ...(shipTo.phone && { phone: shipTo.phone }),
        },
        reservationId: lnPublicId,
      });
      return cjson({
        method,
        available_methods: available,
        flow: 'invoice',
        checkout_url: minted.payUrl,
        ...(lifecycleActive()
          ? { order_status_url: `${origin}/order/${lnAccessToken}/status` }
          : {}),
        lightning: {
          invoice: minted.bolt11,
          amount_sat: minted.amountSat,
          payment_hash: minted.paymentHash,
          expires_at: minted.expiresAt,
        },
        order_public_id: lnPublicId,
        currency: storeCurrency.toUpperCase(),
        subtotal_cents: subtotalCents,
        ...discountEcho,
        shipping_cents: chosen.amountCents,
        shipping_label: chosen.label,
        ...(chosen.instructions && { shipping_instructions: chosen.instructions }),
        total_cents: subtotalCents - discountCents + chosen.amountCents,
        ship_to: shipTo,
        ...(jsonComment.value && { comment: jsonComment.value }),
        items: lines.map((l) => ({
          slug: l.product.slug,
          name: l.name,
          quantity: l.qty,
          variant: l.variant ? { id: l.variant.public_id, label: l.variant.label } : null,
          extras: l.extras.map((e) => ({ id: e.public_id, label: e.label })),
          customization: l.customization,
          unit_price_cents: l.unitPriceCents,
          line_total_cents: l.unitPriceCents * l.qty,
        })),
        note: 'Pay the BOLT11 `lightning.invoice` from any Lightning wallet — the total includes shipping, and the order captures your ship_to address. Settlement is confirmed by the webhook.',
      });
    } catch (error) {
      // The Lightning node can be briefly unreachable. Release the held stock and
      // the guest credential, and return a retryable 503 rather than a 500, so an
      // agent can back off + retry.
      await releaseInventoryReservation(env.DB, lnPublicId, purgeStockProductCache);
      await deleteGuestAccessIfUnsettled(env.DB, lnPublicId);
      console.error(
        JSON.stringify({
          event: 'lightning_invoice_failed',
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      return cjson(
        { error: 'Lightning is temporarily unavailable. Retry shortly, or use another method.', available_methods: available },
        503,
      );
    }
  }

  const { publicId, accessToken } = await claimOrderIdentity(env.DB);
  const provider = await getPaymentProvider(method);
  const items = reservationItems(lines);
  const reserved = await reserveInventory(
    env.DB,
    publicId,
    items,
    reservationTtlSeconds(method, jsonSettings),
    method,
    purgeStockProductCache,
    undefined,
    consentFor(jsonTerms, jsonAccepted),
    vatTerms(cfg.legal),
    null,
    null,
    jsonComment.value,
    discount,
    null,
    ageConfirmedAt(jsonAge, jsonAgeGiven),
    heldSlot,
  );
  if (!reserved) {
    await deleteGuestAccessIfUnsettled(env.DB, publicId);
    if (await codeRefused()) return cjson({ error: t('discount.error.gone'), reason: 'discount_code' }, 409);
    if (await slotGone()) return cjson({ error: 'This slot just filled up.', reason: 'fulfillment_slot', slot_refusal: 'full' }, 409);
    return cjson({ error: 'Some inventory just sold out. Refresh the catalog and retry.' }, 409);
  }

  let result;
  try {
    result = await provider.createCheckout({
      lineItems: lines.map((l) => ({
        name: l.name,
        amountCents: l.unitPriceCents,
        currency: storeCurrency,
        quantity: l.qty,
        imageUrl: new URL(productImageUrl(l.product.image_key, cfg.images.baseUrl), origin).href,
        description: customizationSummary(l.customization),
      })),
      successUrl: `${origin}/order/${accessToken}`,
      cancelUrl: `${origin}/`,
      shipping: method === 'stripe' ? shipping : undefined,
      ...(chosen &&
        shipTo && {
          selectedShipping: {
            label: chosen.label,
            amountCents: chosen.amountCents,
            weightGrams: inAppQuote?.shipmentWeightGrams ?? null,
            deliveryMethod: deliveryMethodOf(chosen),
            instructions: chosen.instructions ?? null,
            address: {
              name: shipTo.name,
              line1: shipTo.line1,
              line2: shipTo.line2,
              city: shipTo.city,
              state: shipTo.state,
              postal: shipTo.postal,
              country: shipTo.country,
              ...(shipTo.phone && { phone: shipTo.phone }),
            },
            email: shipTo.email,
          },
        }),
      ...(discount && { discount: { code: discount.code, amountCents: discount.amountCents } }),
      automaticTax: jsonSettings.taxEnabled ?? cfg.tax.enabled,
      orderItemsJson: JSON.stringify(
        lines.map((l) => ({ id: l.product.id, q: l.qty, n: l.name, p: l.unitPriceCents, v: l.variantId })),
      ),
      metadata: {
        public_id: publicId,
        reservation_id: publicId,
      },
      accessToken,
    });
  } catch (error) {
    await releaseInventoryReservation(env.DB, publicId, purgeStockProductCache);
    await deleteGuestAccessIfUnsettled(env.DB, publicId);
    throw error;
  }

  // Lightning: surface the BOLT11 invoice so an agent with a wallet can pay it
  // directly (no human, no /pay page). Settlement is confirmed by the existing
  // webhook → the order is recorded. Hosted providers expose checkout_url only.
  const ln = result.lightning;
  // Bank transfer: the account and the reference, for the buyer to pay from
  // their own bank. No order exists until the merchant records the transfer.
  const transfer = result.bankTransfer;
  return cjson({
    method, // the rail used: 'stripe' | 'lightning' | 'opennode' | 'bank_transfer' | 'demo'
    available_methods: available, // what else this store offers
    flow: ln ? 'invoice' : transfer ? 'bank_transfer' : 'redirect',
    checkout_url: result.url, // human fallback (QR page for Lightning, hosted page otherwise)
    ...(lifecycleActive() ? { order_status_url: `${origin}/order/${accessToken}/status` } : {}),
    ...(ln && {
      lightning: {
        invoice: ln.invoice,
        amount_sat: ln.amountSat,
        payment_hash: ln.paymentHash,
        expires_at: ln.expiresAt,
      },
    }),
    ...(transfer && {
      bank_transfer: {
        holder: transfer.holder,
        iban: transfer.iban,
        bic: transfer.bic,
        reference: transfer.reference,
        amount_cents: transfer.amountCents,
        expires_at: transfer.expiresAt,
      },
    }),
    order_public_id: publicId,
    currency: storeCurrency.toUpperCase(),
    subtotal_cents: subtotalCents,
    // What the code takes off the items (ADR 0033), whatever the rail.
    ...discountEcho,
    // The rate this order was priced with, when the in-app step chose one —
    // the Lightning branch has always echoed it; demo/OpenNode should too.
    ...(chosen && {
      shipping_cents: chosen.amountCents,
      shipping_label: chosen.label,
      ...(chosen.instructions && { shipping_instructions: chosen.instructions }),
      total_cents: subtotalCents - discountCents + chosen.amountCents,
    }),
    ...(jsonComment.value && { comment: jsonComment.value }),
    items: lines.map((l) => ({
      slug: l.product.slug,
      name: l.name,
      quantity: l.qty,
      variant: l.variant ? { id: l.variant.public_id, label: l.variant.label } : null,
      extras: l.extras.map((e) => ({ id: e.public_id, label: e.label })),
      customization: l.customization,
      unit_price_cents: l.unitPriceCents,
      line_total_cents: l.unitPriceCents * l.qty,
    })),
    note: ln
      ? 'Pay the BOLT11 `lightning.invoice` from any Lightning wallet — no human needed; the order is recorded once settlement is confirmed. Or open checkout_url for the QR page.'
      : transfer
        ? 'Transfer `bank_transfer.amount_cents` to the account in `bank_transfer`, with `bank_transfer.reference` as the label, before `bank_transfer.expires_at`. The order is recorded once the merchant receives the transfer; the stock is held until then.'
        : 'Open checkout_url to complete payment. Shipping and tax (if enabled) are applied on the hosted checkout page; a discount_code is already applied.',
  });
}
