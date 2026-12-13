import { plainTitle } from '../titleMarks/marks.ts';
import { markdownExcerpt } from '../pages/markdown.ts';
import { parseCardVariants } from '../products/cardVariants.ts';
import { displayPrice } from '../products/displayPrice.ts';
import { soldProduct, type ProductSaleColumns, type SaleContext } from '../products/sale.ts';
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
 * never the base price a product with variants is not sold at, nor the
 * regular price of one on sale (ticket #316): the price paid today, without
 * the struck one. The row comes
 * from a listing that read its variants (`card_variants`). No availability:
 * the whole-catalogue response is cached under coarse tags, which a sale does
 * not purge (llms.txt.ts says why).
 */
export function llmsProductLine(
  product: ProductSaleColumns & {
    name: string;
    slug: string;
    description: string | null;
    price_cents: number;
    card_variants: string | null;
  },
  origin: string,
  currency: string,
  sale: SaleContext,
): string {
  const sold = soldProduct(product, parseCardVariants(product.card_variants), null, sale);
  const price = displayPrice(sold.product, sold.variants);
  const amount = formatMoney(price.cents, currency);
  const desc = product.description ? markdownExcerpt(product.description, LLMS_DESCRIPTION_LENGTH) : '';
  return `- [${llmsLinkText(product.name)}](${origin}/products/${product.slug}): ${price.varies ? 'from ' : ''}${amount}${desc ? ` — ${desc}` : ''}`;
}

/**
 * The quote under the store's name: what an agent can do here. A shop that
 * takes no order from agents (`ai.agentCheckout: false`, ticket #281) says so
 * in place of the invitation, rather than leave an agent to look for the
 * checkout.
 */
export function llmsIntro(storeName: string, currency: string, agentCheckout: boolean): string {
  if (agentCheckout) {
    return `> ${storeName} is an online store you can browse and purchase from programmatically. All prices are in ${currency.toUpperCase()}. This file follows the llms.txt convention (https://llmstxt.org). Catalog and category links are live; an agent can complete a purchase via the JSON checkout endpoint under "For agents".`;
  }
  return `> ${storeName} is an online store whose catalog you can browse programmatically. All prices are in ${currency.toUpperCase()}. This file follows the llms.txt convention (https://llmstxt.org). Catalog and category links are live. Purchases are made by a person, on the store's own pages: the store takes no order from an agent.`;
}

/**
 * The last section. Agents allowed to buy (the default) get « For agents »:
 * the payment methods, the JSON catalog, the checkout, the search, the sitemap
 * and the MCP endpoint when one is deployed. Otherwise the section keeps what
 * only reads the catalog, under another name: robots.txt shuts the checkout
 * to robots (ticket #281), and every path written here is one it lets them
 * read.
 *
 * The MCP server is a SEPARATE Worker whose hostname the storefront cannot
 * derive — they share a database, not a config — and many instances never
 * deploy it. So it is advertised only when MCP_URL is set; unset means
 * llms.txt says nothing, rather than pointing agents at an endpoint that does
 * not exist. It sells, so a shop closed to agent purchases never names it.
 */
export function llmsAgentSection(origin: string, options: { agentCheckout: boolean; mcpUrl: string }): string {
  const catalog = `- [Browse the catalog as JSON](${origin}/api/products): \`GET\` (\`?q=\`, \`?limit=\`, \`?offset=\`) → products with prefixed public IDs (\`id: "prod_…"\`; \`price\` is the one the product page shows, the lowest of its variants when \`price_varies\`; the detail route \`/api/products/<slug>\` adds variants \`var_…\`, extras \`xtra_…\` and \`customization_fields\` \`cfld_…\`, the free-text answers a personalised product needs; one with an \`extra_id\` is asked only when that extra is chosen).`;
  const search = `- [Search the catalog](${origin}/search?q=): append a query, e.g. \`/search?q=leather\`. Keyword + semantic matching.`;
  const sitemap = `- [Sitemap](${origin}/sitemap.xml): every product, category, and page URL.`;
  if (!options.agentCheckout) return ['## Catalog data', catalog, search, sitemap].join('\n');

  const mcpUrl = options.mcpUrl.trim();
  const mcpLine = mcpUrl
    ? `\n- [Model Context Protocol endpoint](${mcpUrl}): streamable HTTP. Browse and purchase need no credentials — \`browse_products\`, \`get_product_details\`, \`payment_methods\`, \`create_checkout\`, \`check_order_status\`. Same checkout as the JSON endpoints above.`
    : '';
  return [
    '## For agents',
    `- [List payment methods](${origin}/api/checkout): \`GET\` → \`{ available_methods, default }\`.`,
    catalog,
    `- [Create a checkout](${origin}/api/checkout): \`POST\` with \`Content-Type: application/json\`, body \`{ "items": [{ "product_id": "prod_…", "quantity": number, "variant_id"?: "var_…", "extra_ids"?: ["xtra_…"], "customization"?: { "cfld_…": string } }], "method"?: string, "comment"?: string }\` → \`{ "checkout_url": string, "order_status_url": string }\`. \`comment\` is the buyer's message on the order, taken only where \`GET /api/checkout\` returns a \`comment\` object (with its \`max_length\`). IDs are the catalog's prefixed public IDs; \`slug\` is accepted in place of \`product_id\` as a convenience. Numeric IDs are rejected with 400. Pricing and stock are resolved server-side; CORS is open for browser-based callers. Poll \`order_status_url\` for \`confirming | expired | paid | refunded\`; a paid item may include a token-protected \`download_url\`. After submitting payment, keep polling through \`expired\` until \`paid\` or HTTP 410 because verified settlement can arrive late.`,
    search,
    `${sitemap}${mcpLine}`,
  ].join('\n');
}
