import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { applySubmittedQuantities, cartFits, readCart, writeCart, CART_QTY_MAX } from '../../features/cart/cart';
import { cartKey, parseCartKey } from '../../features/cart/key';
import { getProductByPublicId } from '../../features/products/db';
import { listVariants, getExtrasByPublicIds } from '../../features/products/variants';
import { chosenVariant } from '../../features/products/options';
import { listCustomFields } from '../../features/products/customFields';
import { checkCustomization, readCustomValues } from '../../features/products/customization';
import { parsePublicId } from '../../features/ids/publicId.ts';
import { getStoreSettings } from '../../features/settings/db';
import { t } from '../../features/i18n/index.ts';
import { DISCOUNT_CODE_FIELD, normalizeDiscountCode } from '../../features/discounts/code.ts';
import { readAppliedCode } from '../../features/discounts/cookie.ts';

export const prerender = false;

// POST /api/cart — add / update / remove a line, then back to the cart.
// Lines are keyed by product[:variant][#extras][~text] (cart/key.ts). `add`
// resolves the chosen variant + extras and judges the personalisation text
// (validated against D1); `update`/`remove` act on the line key. Numeric row
// IDs are never accepted.
export const POST: APIRoute = async ({ request, cookies, url, redirect }) => {
  const form = await request.formData();
  const action = String(form.get('_action'));
  const cart = readCart(cookies);
  const partial = request.headers.get('x-partial') === '1';
  // Cart switched off in Réglages → Général (browse-only); refuse all cart mutations.
  if (!(await getStoreSettings(env.DB)).cartEnabled) {
    return partial ? new Response(null, { status: 204 }) : redirect('/', 303);
  }
  const done = () =>
    partial ? new Response(null, { status: 204 }) : redirect('/cart', 303);

  // ── update_all: every line's `qty:<key>` field at once ──────────────────────
  // What the cart page and the drawer submit, so a quantity typed on one line
  // is not lost by pressing a button on another. The drawer's "Commander" posts
  // here with then=express; `then` names a page, never a URL.
  if (action === 'update_all') {
    // A discount code typed in the cart and sent by Enter lands here, the
    // form's first button being « Mettre à jour ». Changed, it goes on to
    // /api/discount with this same body (a 307), which keeps the quantities
    // too and judges the code where codes are judged (ADR 0033).
    if (form.has(DISCOUNT_CODE_FIELD) && normalizeDiscountCode(form.get(DISCOUNT_CODE_FIELD)) !== readAppliedCode(cookies)) {
      return new Response(null, { status: 307, headers: { location: '/api/discount' } });
    }
    if (applySubmittedQuantities(cart, form)) writeCart(cookies, cart, url.protocol === 'https:');
    if (!partial && form.get('then') === 'express') return redirect('/express', 303);
    return done();
  }

  // ── update / remove: operate on the exact line key ──────────────────────────
  if (action === 'update' || action === 'remove') {
    const key = String(form.get('key') ?? '');
    if (parseCartKey(key)) {
      if (action === 'remove') {
        delete cart[key];
      } else {
        const qty = Number(form.get('qty'));
        if (Number.isInteger(qty) && qty > 0) cart[key] = Math.min(qty, CART_QTY_MAX);
        else delete cart[key];
      }
    }
    writeCart(cookies, cart, url.protocol === 'https:');
    return done();
  }

  // ── add: product + (required) variant + (optional) extras ───────────────────
  const productPublicId = parsePublicId(form.get('product_id'), 'product');
  const product = productPublicId ? await getProductByPublicId(env.DB, productPublicId) : null;
  if (!product || !product.active || !product.public_id) return done();

  // Variant is required when the product has any.
  const variants = await listVariants(env.DB, product.id);
  let variantPublicId: string | null = null;
  if (variants.length > 0) {
    // A two-axis page posts its values (ADR 0041), a one-axis page the variant.
    const chosen = chosenVariant(variants, {
      variantId: parsePublicId(form.get('variant_id'), 'variant'),
      option1: form.get('option1')?.toString(),
      option2: form.get('option2')?.toString(),
    });
    if (!chosen) {
      if (partial) return new Response(null, { status: 204 });
      const label = product.variant_label || t('product.option');
      return redirect(
        `/products/${product.slug}?error=${encodeURIComponent(
          t('product.error.chooseOption', { option: label }),
        )}`,
        303,
      );
    }
    variantPublicId = chosen.public_id;
  }

  // Extras: keep only valid, active ones that belong to the product.
  const wantExtras = form
    .getAll('extra')
    .map((v) => parsePublicId(v, 'extra'))
    .filter((v): v is string => v !== null);
  const extras = wantExtras.length
    ? await getExtrasByPublicIds(env.DB, product.id, wantExtras)
    : [];

  // Personalisation: a required field left blank or a text past its maximum
  // sends the shopper back to the product with the reason. The drawer's
  // request gets a 422, on which the shell's script posts the form again as a
  // page, so the reason is shown rather than an unchanged drawer (Layout.astro).
  const fields = await listCustomFields(env.DB, product.id);
  const custom = checkCustomization(fields, readCustomValues(fields, (name) => form.get(name)), extras);
  const backToProduct = (message: string) =>
    partial
      ? new Response(null, { status: 422 })
      : redirect(`/products/${product.slug}?error=${encodeURIComponent(message)}`, 303);
  if (!custom.ok) return backToProduct(custom.error);

  const key = cartKey(
    product.public_id,
    variantPublicId,
    extras.flatMap((e) => (e.public_id ? [e.public_id] : [])),
    custom.values,
  );
  cart[key] = Math.min((cart[key] ?? 0) + 1, CART_QTY_MAX);
  // A cookie past its budget is dropped by the browser, cart and all.
  if (!cartFits(cart)) return backToProduct(t('cart.error.full'));

  writeCart(cookies, cart, url.protocol === 'https:');
  return done();
};
