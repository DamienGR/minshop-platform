import { secondsToMidnight } from '../i18n/format';
import { saleChangesTonight, type ProductSaleColumns, type SaleContext } from '../products/sale';

export const PUBLIC_CACHE_CONTROL = 'public, max-age=0, s-maxage=600';
export const PRIVATE_CACHE_CONTROL = 'private, no-store';

/** The shared TTL of PUBLIC_CACHE_CONTROL, in seconds. */
const PUBLIC_TTL = 600;

/**
 * The directive of a page that shows these products (ticket #316): the shared
 * one, unless a reduction among them starts or ends at the shop's next
 * midnight and that comes sooner than ten minutes. The price then changes
 * without any write to purge the page, and the checkout already charges the
 * new one: the edge must not keep showing the old one past midnight. Null
 * leaves the shared directive to the middleware.
 */
export function saleCacheControl(
  products: readonly ProductSaleColumns[],
  context: SaleContext,
  now: Date = new Date(),
): string | null {
  if (!products.some((product) => saleChangesTonight(product, context.today))) return null;
  const seconds = secondsToMidnight(now, context.timeZone);
  return seconds < PUBLIC_TTL ? `public, max-age=0, s-maxage=${Math.max(seconds, 1)}` : null;
}

export function isPublicCatalogApi(pathname: string): boolean {
  return pathname === '/api/products' || pathname.startsWith('/api/products/');
}

/** Storefront routes whose HTML is identical for every shopper. */
export function isPublicStorefrontPath(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/products' ||
    pathname.startsWith('/product/') ||
    pathname === '/search' ||
    pathname.startsWith('/products/') ||
    pathname.startsWith('/category/') ||
    pathname.startsWith('/categories/') ||
    pathname.startsWith('/pages/') ||
    pathname === '/robots.txt' ||
    pathname === '/sitemap.xml' ||
    pathname === '/llms.txt'
  );
}

/**
 * Pages/endpoints whose response can contain shopper, payment, or admin data.
 * Their policy is authoritative: responseCacheControl deliberately replaces
 * any route-set directive with private, no-store on every response path.
 */
export function isPrivatePath(pathname: string): boolean {
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/api/admin' ||
    pathname.startsWith('/api/admin/') ||
    pathname === '/api/internal' ||
    pathname.startsWith('/api/internal/') ||
    pathname === '/account' ||
    pathname.startsWith('/account/') ||
    pathname === '/order' ||
    pathname.startsWith('/order/') ||
    pathname === '/pay' ||
    pathname.startsWith('/pay/') ||
    pathname === '/payment-setup' ||
    pathname.startsWith('/payment-setup/') ||
    pathname === '/partials' ||
    pathname.startsWith('/partials/') ||
    pathname === '/express' ||
    pathname === '/cart' ||
    pathname === '/checkout' ||
    pathname === '/api/cart' ||
    pathname === '/api/checkout'
  );
}

/**
 * Explicit allowlist for the shared page policy. Known public successes and
 * permanent legacy redirects get the storefront directive; private paths are
 * always no-store; other routes retain an explicit policy of their own and
 * otherwise fall back to no-store. Cloudflare's heuristic caching never decides.
 */
export function responseCacheControl(
  pathname: string,
  status: number,
  existing: string | null,
  productError = false,
): string {
  if (isPrivatePath(pathname) || productError) return PRIVATE_CACHE_CONTROL;

  const publicResponse =
    (status === 200 || status === 301) &&
    (isPublicCatalogApi(pathname) || isPublicStorefrontPath(pathname));
  if (publicResponse) return existing ?? PUBLIC_CACHE_CONTROL;

  // Non-page routes such as immutable /images objects may own a more specific
  // policy. Preserve explicit choices; only close the heuristic-cache gap when
  // the route emitted no directive.
  return existing ?? PRIVATE_CACHE_CONTROL;
}
