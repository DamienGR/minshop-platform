/**
 * The price a product shows: on its card, on its page, in its JSON-LD, in
 * llms.txt and in the JSON catalogue (ticket #280).
 *
 * With variants, the variant is what is sold, so the product's own
 * `price_cents` is never charged: the lowest variant price is shown, « à partir
 * de » when they differ. Without, the product's price. Each surface used to
 * decide for itself, and llms.txt kept the base price a merchant had left at
 * 45 € under variants at 30, 33 and 35 €.
 *
 * Pure: the caller passes the ACTIVE variants it read (a listing's
 * `card_variants`, the page's own read).
 */

export interface DisplayPrice {
  /** What the product shows: the lowest price it can be bought at. */
  cents: number;
  /** The highest, equal to `cents` when the price does not vary. */
  highCents: number;
  /** True when the variants are not all at one price: « à partir de ». */
  varies: boolean;
}

export function displayPrice(
  product: { price_cents: number },
  variants: readonly { price_cents: number }[],
): DisplayPrice {
  if (variants.length === 0) {
    return { cents: product.price_cents, highCents: product.price_cents, varies: false };
  }
  const prices = variants.map((variant) => variant.price_cents);
  const cents = Math.min(...prices);
  const highCents = Math.max(...prices);
  return { cents, highCents, varies: cents !== highCents };
}
