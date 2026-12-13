import type { APIRoute } from 'astro';
import { PUBLIC_CACHE_CONTROL, saleCacheControl } from '../features/cache/public';
import { saleContext } from '../features/products/saleContext';
import { env } from 'cloudflare:workers';
import { getConfig } from '../config';
import { listListedProducts, countProducts } from '../features/products/db';
import { listVisibleCategories } from '../features/categories/db';
import { listPublishedPages } from '../features/pages/db';
import { publicOrigin } from '../features/http/origin';
import { llmsAgentSection, llmsIntro, llmsLinkText as linkText, llmsPageLine, llmsProductLine } from '../features/seo/llms';
import { activeTitleMarks } from '../features/titleMarks/active';

export const prerender = false;

// /llms.txt — the llmstxt.org convention: a concise, link-rich map of the store
// for LLMs/agents. Beyond the usual catalog, it documents the JSON checkout so an
// agentic buyer can go from "what's for sale" to "place the order" without scraping,
// unless the shop takes no order from agents (`ai.agentCheckout`, ticket #281).
export const GET: APIRoute = async ({ url, locals }) => {
  const origin = publicOrigin(url.origin, env.CANONICAL_ORIGIN);
  const { currency, ai } = getConfig();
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
  // The prices paid today (ticket #316), in the shop's calendar.
  const sale = saleContext(locals.settings);
  const productLines = products.map((p) => llmsProductLine(p, origin, currency, sale));

  const categoryLines = categories.map(
    (c) => `- [${linkText(c.name)}](${origin}/categories/${c.slug})`,
  );

  // Merchant-authored informational pages (shipping, returns, policies) — the
  // context an agent needs that the catalog itself doesn't carry. Their titles
  // go without the theme's codes (ticket #251).
  const pageLines = pages.map((p) => llmsPageLine(p, origin, activeTitleMarks));

  // Optional: this store's MCP endpoint, when one is deployed (llmsAgentSection
  // says why only then). Unset means the empty string, never a placeholder host.
  const mcpUrl = (env.MCP_URL ?? '').trim();

  const body = `# ${storeName}

${llmsIntro(storeName, currency, ai.agentCheckout)}

## Products
${productLines.length > 0 ? productLines.join('\n') : '- (no products listed)'}

## Categories
${categoryLines.length > 0 ? categoryLines.join('\n') : '- (no categories)'}
${pageLines.length > 0 ? `\n## Pages\n${pageLines.join('\n')}\n` : ''}
${llmsAgentSection(origin, { agentCheckout: ai.agentCheckout, mcpUrl })}
`;

  return new Response(body, {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      // Shorter when a reduction changes at midnight: no write purges it then.
      'cache-control': saleCacheControl(products, sale) ?? PUBLIC_CACHE_CONTROL,
    },
  });
};
