import type { APIRoute } from 'astro';
import { PUBLIC_CACHE_CONTROL } from '../features/cache/public';
import { env } from 'cloudflare:workers';
import { getConfig } from '../config';
import { listListedProducts, countProducts } from '../features/products/db';
import { listVisibleCategories } from '../features/categories/db';
import { listPublishedPages } from '../features/pages/db';
import { publicOrigin } from '../features/http/origin';
import { llmsLinkText as linkText, llmsPageLine, llmsProductLine } from '../features/seo/llms';
import { activeTitleMarks } from '../features/titleMarks/active';
import { effectiveAiPolicy } from '../features/seo/aiPolicy';

export const prerender = false;

// /llms.txt — the llmstxt.org convention: a concise, link-rich map of the store
// for LLMs/agents. Beyond the usual catalog, it documents the JSON checkout so an
// agentic buyer can go from "what's for sale" to "place the order" without scraping.
export const GET: APIRoute = async ({ url, locals }) => {
  const origin = publicOrigin(url.origin, env.CANONICAL_ORIGIN);
  const { currency } = getConfig();
  // The middleware loads the settings overlay for this path as for a page: the
  // name set in Admin → Réglages wins over the build-time default. A settings
  // save purges the shell tag this response carries.
  const storeName = locals.settings?.storeName ?? getConfig().storeName;

  const total = await countProducts(env.DB);
  // With their variants: a line says the price the page shows (ticket #280).
  const products = total > 0 ? await listListedProducts(env.DB, total, 0) : [];
  const categories = await listVisibleCategories(env.DB);
  const pages = await listPublishedPages(env.DB);

  // This whole-catalog response carries coarse tags, so checkout-frequency
  // product-tag purges cannot keep stock honest here. Omit availability; the
  // catalog API and checkout resolve it through product-scoped/live reads.
  const productLines = products.map((p) => llmsProductLine(p, origin, currency));

  const categoryLines = categories.map(
    (c) => `- [${linkText(c.name)}](${origin}/categories/${c.slug})`,
  );

  // Merchant-authored informational pages (shipping, returns, policies) — the
  // context an agent needs that the catalog itself doesn't carry. Their titles
  // go without the theme's codes (ticket #251).
  const pageLines = pages.map((p) => llmsPageLine(p, origin, activeTitleMarks));

  // Optional: this store's MCP endpoint, when one is deployed. The MCP server is
  // a SEPARATE Worker whose hostname the storefront cannot derive — they share a
  // database, not a config — and many instances never deploy it. So it is
  // advertised only when MCP_URL is set; unset means llms.txt says nothing,
  // rather than pointing agents at an endpoint that does not exist.
  const mcpUrl = (env.MCP_URL ?? '').trim();
  const mcpLine = mcpUrl
    ? `\n- [Model Context Protocol endpoint](${mcpUrl}): streamable HTTP. Browse and purchase need no credentials — \`browse_products\`, \`get_product_details\`, \`payment_methods\`, \`create_checkout\`, \`check_order_status\`. Same checkout as the JSON endpoints above.`
    : '';

  const forAgents = `
## For agents
- [List payment methods](${origin}/api/checkout): \`GET\` → \`{ available_methods, default }\`.
- [Browse the catalog as JSON](${origin}/api/products): \`GET\` (\`?q=\`, \`?limit=\`, \`?offset=\`) → products with prefixed public IDs (\`id: "prod_…"\`; \`price\` is the one the product page shows, the lowest of its variants when \`price_varies\`; the detail route \`/api/products/<slug>\` adds variants \`var_…\`, extras \`xtra_…\` and \`customization_fields\` \`cfld_…\`, the free-text answers a personalised product needs; one with an \`extra_id\` is asked only when that extra is chosen).
- [Create a checkout](${origin}/api/checkout): \`POST\` with \`Content-Type: application/json\`, body \`{ "items": [{ "product_id": "prod_…", "quantity": number, "variant_id"?: "var_…", "extra_ids"?: ["xtra_…"], "customization"?: { "cfld_…": string } }], "method"?: string, "comment"?: string }\` → \`{ "checkout_url": string, "order_status_url": string }\`. \`comment\` is the buyer's message on the order, taken only where \`GET /api/checkout\` returns a \`comment\` object (with its \`max_length\`). IDs are the catalog's prefixed public IDs; \`slug\` is accepted in place of \`product_id\` as a convenience. Numeric IDs are rejected with 400. Pricing and stock are resolved server-side; CORS is open for browser-based callers. Poll \`order_status_url\` for \`confirming | expired | paid | refunded\`; a paid item may include a token-protected \`download_url\`. After submitting payment, keep polling through \`expired\` until \`paid\` or HTTP 410 because verified settlement can arrive late.${mcpLine}
`;

  // The merchant may stop inviting agents to buy (ticket #281): the section
  // goes, and robots.txt shuts the API it documented. Search and the sitemap
  // are for every reader.
  const agents = effectiveAiPolicy(locals.settings?.aiPolicy).checkout;
  const intro = agents
    ? `${storeName} is an online store you can browse and purchase from programmatically. All prices are in ${currency.toUpperCase()}. This file follows the llms.txt convention (https://llmstxt.org). Catalog and category links are live; an agent can complete a purchase via the JSON checkout endpoint under "For agents".`
    : `${storeName} is an online store. All prices are in ${currency.toUpperCase()}. This file follows the llms.txt convention (https://llmstxt.org). Catalog and category links are live.`;

  const body = `# ${storeName}

> ${intro}

## Products
${productLines.length > 0 ? productLines.join('\n') : '- (no products listed)'}

## Categories
${categoryLines.length > 0 ? categoryLines.join('\n') : '- (no categories)'}
${pageLines.length > 0 ? `\n## Pages\n${pageLines.join('\n')}\n` : ''}
## Find more
- [Search the catalog](${origin}/search?q=): append a query, e.g. \`/search?q=leather\`. Keyword + semantic matching.
- [Sitemap](${origin}/sitemap.xml): every product, category, and page URL.
${agents ? forAgents : ''}`;

  return new Response(body, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': PUBLIC_CACHE_CONTROL,
    },
  });
};
