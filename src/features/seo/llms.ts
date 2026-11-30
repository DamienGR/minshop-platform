import { plainTitle } from '../titleMarks/marks.ts';
import { markdownExcerpt } from '../pages/markdown.ts';
import { parseCardVariants } from '../products/cardVariants.ts';
import { displayPrice } from '../products/displayPrice.ts';
import { formatMoney } from '../../money.ts';

/**
 * Lines of `/llms.txt` (src/pages/llms.txt.ts), pure so the suite can read
 * them with a theme's title codes (ticket #251) and a product's variants
 * (ticket #280).
 */

/** Markdown link text can't contain unescaped brackets; names and titles are
 *  free text, so strip brackets and collapse whitespace. Slugs are URL-safe
 *  already. */
export const llmsLinkText = (s: string) => s.replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();

/** How long a product's description runs on its line. */
export const LLMS_DESCRIPTION_LENGTH = 100;

/** A published page: its title as plain text, the theme's codes removed
 *  before the brackets, which would leave the code's word behind. */
export function llmsPageLine(
  page: { title: string; slug: string },
  origin: string,
  titleMarks: readonly string[],
): string {
  return `- [${llmsLinkText(plainTitle(page.title, titleMarks))}](${origin}/pages/${page.slug})`;
}

/**
 * A product: the price its page shows, « from » when its variants differ
 * (ticket #280), then the start of its description, cut on a word.
 *
 * An AI that reads this file copies the price it finds, so it is the page's,
 * never the base price a product with variants is not sold at. The row comes
 * from a listing that read its variants (`card_variants`). No availability:
 * the whole-catalogue response is cached under coarse tags, which a sale does
 * not purge (llms.txt.ts says why).
 */
export function llmsProductLine(
  product: {
    name: string;
    slug: string;
    description: string | null;
    price_cents: number;
    card_variants: string | null;
  },
  origin: string,
  currency: string,
): string {
  const price = displayPrice(product, parseCardVariants(product.card_variants));
  const amount = formatMoney(price.cents, currency);
  const desc = product.description ? markdownExcerpt(product.description, LLMS_DESCRIPTION_LENGTH) : '';
  return `- [${llmsLinkText(product.name)}](${origin}/products/${product.slug}): ${price.varies ? 'from ' : ''}${amount}${desc ? ` — ${desc}` : ''}`;
}
