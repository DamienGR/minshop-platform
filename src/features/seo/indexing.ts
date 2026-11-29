/**
 * What a storefront document tells search engines about its own indexing
 * (ticket #275): the `robots` meta it carries, and whether it names a
 * canonical address.
 *
 * Two reasons keep a document out of the index:
 *
 * - the storefront is closed (`storefrontIndexable()`): every page says
 *   `noindex`, and keeps its canonical, as it always has;
 * - the page itself asks to stay out: the cart, the search results, the page
 *   not found. Nothing there to rank for, and the cart is linked from every
 *   page. They say `noindex, follow`, so the links they carry still count, and
 *   name no canonical: a page that asks to stay out of the index has no
 *   address to be indexed under, and the two signals would contradict each
 *   other.
 *
 * robots.txt does not list those pages: a crawler it keeps out never reads
 * their `noindex`.
 *
 * Pure, so its test can sit beside it; the layout is its one caller.
 */
export interface DocumentIndexing {
  /** The `<meta name="robots">` content, or null for none. */
  robots: 'noindex' | 'noindex, follow' | null;
  /** Whether the document carries `<link rel="canonical">` and `og:url`. */
  canonical: boolean;
}

export function documentIndexing(options: {
  /** `storefrontIndexable()`: false while the shop cannot take an order. */
  storefrontIndexable: boolean;
  /** The page's own request to stay out of the index. */
  noindex: boolean;
}): DocumentIndexing {
  return {
    robots: !options.storefrontIndexable ? 'noindex' : options.noindex ? 'noindex, follow' : null,
    canonical: !options.noindex,
  };
}
