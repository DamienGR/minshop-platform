/**
 * Presentation models for store-owned templates.
 *
 * These are the ONLY shapes an editable storefront file receives. Database rows
 * are deliberately absent: a row would publish internal numeric IDs, storage
 * keys, mutable columns, and query-specific accidents as a de facto contract,
 * and every one of those becomes something a template edit can break.
 *
 * Two rules govern what belongs here:
 *
 * 1. Values arrive resolved. A template never derives an R2 URL, calculates
 *    money, infers stock from a quantity, or constructs an API path.
 * 2. The contract stays as small as the default template needs. Every field is
 *    a compatibility promise; an unused one is a promise bought for nothing.
 */

/**
 * A fully resolved image. Never an image key and never an unresolved delivery
 * choice: `src`/`srcset` already reflect the store's original-vs-Cloudflare
 * setting and the usage's width ladder, decided in the builder where that
 * setting is known.
 */
export interface StorefrontImage {
  /** Root-relative or absolute URL; never an R2 key. */
  src: string;
  /** Responsive candidates, when the delivery mode produces a ladder. */
  srcset?: string;
  /** Browser sizing hint paired with `srcset`. */
  sizes?: string;
  alt: string;
  /**
   * Marks the page's likely LCP image. Upstream decides this, because it
   * selects both the wider fallback candidate and the eager/high-priority
   * attributes — a template that could set one without the other would be able
   * to silently regress LCP.
   */
  priority: boolean;
}

/**
 * One variant under a card — a swatch in a list's colour chart (ticket #161).
 * A label and an availability, never a price or a quantity: the card is a
 * link to the product page, where the variant is chosen and priced.
 */
export interface StorefrontCardVariant {
  label: string;
  /** False when this variant is sold out; the same rule as the product page. */
  inStock: boolean;
  /** The variant's own photo, resolved like the card's, or null when it names
   *  none — a swatch then has nothing to show but its label. */
  image: StorefrontImage | null;
}

/** A product as a catalog/search/recommendation card. */
export interface ProductCardModel {
  /** `prod_` public ID. Never a row ID. */
  id: string;
  name: string;
  /** Root-relative product URL. */
  href: string;
  image: StorefrontImage;
  /**
   * The second photo of the product's gallery (ticket #319) — worn, in
   * situation — for a theme that shows it on hover; null for a product with
   * one photo. Resolved like `image` (its alt is the photo's, else the
   * product's name), never a priority image, so it loads lazily. A theme that
   * does not read it renders exactly as before.
   */
  secondaryImage: StorefrontImage | null;
  /** Server-formatted price in the store's currency: the lowest variant's when
   *  the product has variants, as on its page. Display only — money is never
   *  posted back from a template as authority. */
  formattedPrice: string;
  /** True when the variants disagree on price, so the card reads "from …". */
  priceVaries: boolean;
  /** The price a reduction is announced against (ticket #316): the lowest of
   *  the 30 days before it began, formatted; null when nothing is announced.
   *  A theme prints it struck through beside `formattedPrice`, through the
   *  `<SalePrice>` control or with its markers (`[data-compare-at-price]`). */
  compareAtPrice: string | null;
  /** Off that price, a whole percent rounded down; null with it. */
  discountPercent: number | null;
  /** « 44,74 €/kg » (ticket #310), computed and formatted upstream; null
   *  without a net quantity, or when the variants disagree on it. */
  unitPrice: string | null;
  /** « 190 g », as the merchant gave it; null on the same terms. */
  netQuantity: string | null;
  /** Availability as a boolean, deliberately not a quantity: exact stock counts
   *  stay private, and bucket-level changes avoid cache invalidation. With
   *  variants, true while any one is in stock — the variant is the unit sold. */
  inStock: boolean;
  /** The merchant's name for the variant group ("Tissu"), or null. */
  variantLabel: string | null;
  /** Active variants in the merchant's order; empty for a product without. */
  variants: StorefrontCardVariant[];
  /** The merchant's tags (ticket #159): slugs such as `nouveau`, which mean
   *  what the theme makes them mean — a badge, a hidden line. Empty for none. */
  tags: string[];
}

/** A resolved navigation link. Targets are validated upstream, so a template
 *  never renders a dead link or has to ask whether one is publishable. */
export interface StorefrontLink {
  text: string;
  href: string;
}

/**
 * A category as a theme may present it — its photo, its sentence, and the line
 * of its sub-categories under it (ticket #158). Extends the link, so a theme
 * that prints only `text` and `href` reads it as before.
 */
export interface StorefrontCategory extends StorefrontLink {
  /** Plain text, already trimmed; null when the merchant wrote none. */
  description: string | null;
  /** Resolved like a card image; null when the category has none — a theme
   *  decides what an imageless category looks like. */
  image: StorefrontImage | null;
  /** Its direct sub-categories, in the order the merchant chose in Admin →
   *  Catégories (ticket #228); by name while they have not ranged them. */
  children: StorefrontLink[];
}

/**
 * Everything the header and footer need, for every route that renders them.
 *
 * The shell is not browse-only: it wraps cart, checkout, payment, account, and
 * Admin login too. So this model is deliberately inert — links, labels, and
 * flags. Nothing here can start a request or change state.
 */
export interface StorefrontShellModel {
  storeName: string;
  /** Resolved header logo, or null to fall back to the store name as text. */
  logo: StorefrontImage | null;
  /** Escaped message plus an already-validated link, or null when unset. */
  announcement: { text: string; href: string | null } | null;
  headerLinks: StorefrontLink[];
  footerLinks: StorefrontLink[];
  /** Form action plus the current query, so the field repopulates on /search. */
  search: { action: string; query: string };
  cart: { enabled: boolean; href: string };
  account: { enabled: boolean; href: string };
  /**
   * The texts the theme declares in its `texts.ts` (tickets #165, #225), by
   * key — a delivery promise in the top bar, a footer pledge: what the
   * merchant wrote in Admin → Textes du thème, else the slot's default. Every
   * declared key is present, on every route the shell wraps, `/checkout` and
   * `/pay` included; a theme that declares none gets `{}`. The same record the
   * home and the product page receive.
   */
  texts: Record<string, ThemeText>;
}

/** One sort control. `current` marks the field the list is ordered by; clicking
 *  it again flips direction, which is why `href` already carries the flip. */
export interface StorefrontSortOption {
  label: string;
  href: string;
  current: boolean;
  /** Direction currently applied, on the current option only. */
  direction: 'asc' | 'desc' | null;
}

export interface StorefrontSortModel {
  options: StorefrontSortOption[];
}

/** A page link, or an elision gap when `page` is null. */
export interface StorefrontPaginationItem {
  page: number | null;
  href: string | null;
  current: boolean;
}

export interface StorefrontPaginationModel {
  page: number;
  totalPages: number;
  prevHref: string | null;
  nextHref: string | null;
  /** Windowed page list, gaps included — e.g. 1 … 4 5 6 … 20. */
  items: StorefrontPaginationItem[];
}

/**
 * The catalog, rendered at both `/` and `/products`.
 *
 * Every URL here is already built and bounded. A template neither parses query
 * parameters nor constructs them: page and sort links carry the exact query
 * semantics the catalog depends on, including dropping defaults so the canonical
 * URL stays clean and cacheable.
 */
export interface CatalogPageModel {
  /**
   * Which of the two routes is rendering (ticket #84): `home` at `/`, where the
   * catalog is the home page, `products` at `/products`, the list's own URL.
   * A theme that makes its home a showcase and keeps `/products` a list reads
   * THIS, never the shape of a sort or page link.
   */
  route: 'home' | 'products';
  eyebrow: string;
  heading: string;
  /** The top-level categories, in the order the merchant chose (ticket #228;
   *  by name while unranged), each with its sub-categories. */
  categories: StorefrontCategory[];
  products: ProductCardModel[];
  /**
   * The product put forward (ticket #164): the merchant's choice in Admin →
   * Réglages while it is active, else the newest product in stock, else the
   * newest — null only for an empty catalogue. The same on every page of the
   * list, and possibly one of `products` too: whether to show it twice is the
   * theme's call. Its image is resolved as the page's likely LCP.
   */
  featured: ProductCardModel | null;
  /**
   * The texts the theme declares in its `texts.ts` (ticket #165), by key: what
   * the merchant wrote in Admin → Textes du thème, else the slot's default.
   * Every declared key is present; a theme that declares none gets `{}`. The
   * shell and the product page receive the same record (ticket #225).
   */
  texts: Record<string, ThemeText>;
  /**
   * The home's rows of products the theme declares in its `selections.ts`
   * (ticket #313), by key: each filled by the merchant in Admin → Textes du
   * thème with a category or a tag, whatever page of the list its products
   * are on. Every declared key is present on the home, a row left empty with
   * no products; `/products`, and a theme that declares none, get `{}`.
   */
  selections: Record<string, HomeSelectionModel>;
  sort: StorefrontSortModel;
  pagination: StorefrontPaginationModel;
}

/** One row of the home (ticket #313), as `CatalogPageModel.selections` holds it. */
export interface HomeSelectionModel {
  /** The merchant's title, else the category's name, else the theme's label. */
  title: string;
  /** The category's page, for a « Tout voir » link; null for a tag, which no
   *  page lists, and for a row the merchant left empty. */
  href: string | null;
  /** Active products only, at most the row's `limit`, in the order the
   *  merchant chose: the category's own, or the newest first. Empty when the
   *  row is unfilled, its category hidden, or nothing in it is on sale. */
  products: ProductCardModel[];
}

/**
 * A category's page (ticket #312), drawn by the theme's optional
 * `CategoryPage.astro`, else by the core's template, which is the page as it
 * always was. The route keeps the 404, the canonical, the JSON-LD and the
 * cache tags: a template receives this and decides only how it looks.
 *
 * Every URL is built: sort and page links carry the query semantics the
 * category depends on (the merchant's order, the bare path), as the
 * catalogue's do.
 */
export interface CategoryPageModel {
  /** The way back: « Boutique » (the catalogue), then each ancestor from the
   *  top, the category itself last. */
  breadcrumb: StorefrontLink[];
  name: string;
  /** Its own sentence (Admin → Catégories), plain text; null when none. */
  description: string | null;
  /** Its photo (Admin → Catégories), resolved as the page's likely LCP; null
   *  when it has none. The core's own page does not draw it. */
  image: StorefrontImage | null;
  /** Its direct sub-categories, in the merchant's order. */
  children: StorefrontLink[];
  /** This page of its products; empty for an empty category. */
  products: ProductCardModel[];
  sort: StorefrontSortModel;
  pagination: StorefrontPaginationModel;
  /** The page's own text (ticket #282), rendered by the storefront's one
   *  Markdown renderer; on the first page only, null otherwise. Print it with
   *  `set:html` inside an element of class `markdown-content`. */
  pageTextHtml: string | null;
  /** The theme's texts (ticket #165), as the catalogue receives them. */
  texts: Record<string, ThemeText>;
}

/**
 * The search page (ticket #312), drawn by the theme's optional
 * `SearchPage.astro`, else by the core's template. The route keeps the
 * search, the `noindex` and the cache tags.
 */
export interface SearchPageModel {
  /** What was searched, normalised; '' when nothing was. */
  query: string;
  /** How many products match, all pages together. */
  total: number;
  /** The spelling the search corrected the query to, or null. */
  correctedTo: string | null;
  /** This page of the matches. */
  products: ProductCardModel[];
  /** Products from the same categories, topping up a short first page of
   *  matches; empty otherwise, and always empty when nothing matched. */
  more: ProductCardModel[];
  pagination: StorefrontPaginationModel;
  texts: Record<string, ThemeText>;
}

/**
 * A text the theme lets the merchant edit (ticket #165, ADR 0027), declared in
 * the theme's optional `src/themes/<id>/texts.ts`. One declaration serves every
 * template that receives `texts` — the header and footer (`shell.texts`), the
 * home (`model.texts` of the catalogue) and the product page (`model.texts`,
 * ticket #225) — and the template decides where each key goes:
 *
 *     import type { ThemeTextSlot } from '../../features/storefront/models';
 *     export const texts = [
 *       { key: 'hero.title', label: 'Titre de l’accueil', default: 'Né à l’atelier',
 *         maxLength: 80, format: 'text' },
 *     ] satisfies ThemeTextSlot[];
 *
 * The label and help are shown in the admin, so they are written for the
 * merchant, in French.
 */
export interface ThemeTextSlot {
  /** What the template reads, `model.texts['hero.title']`: a lowercase letter,
   *  then letters, digits, `.` or `-` — 64 characters at most. */
  key: string;
  label: string;
  /** One sentence under the field, for where the text appears. */
  help?: string;
  /** Shown until the merchant writes something; may be ''. */
  default: string;
  /** In characters, 5 000 at most. A longer text is refused at saving. */
  maxLength: number;
  /** `text`: one line, whitespace collapsed. `markdown`: rendered without HTML
   *  (invariant 11), the way a page body is. */
  format: 'text' | 'markdown';
}

/** One theme text, resolved. `html` is the rendered Markdown of a `markdown`
 *  slot, safe for `set:html`; null for a `text` slot, which prints `text`. */
export interface ThemeText {
  text: string;
  html: string | null;
}

/**
 * One line of a product's technical sheet (ticket #309, ADR 0038), declared in
 * the theme's optional `src/themes/<id>/productFields.ts` — the allergens of a
 * jar, the grapes of a wine, the dimensions of a bag. The merchant fills it in
 * on each product (Admin → Produits, « Fiche technique »), and the product
 * page receives it in `model.fields[key]`:
 *
 *     import type { ThemeProductField } from '../../features/storefront/models';
 *     export const productFields = [
 *       { key: 'dimensions', label: 'Dimensions', help: 'Hauteur × largeur, en cm.',
 *         format: 'text', maxLength: 120 },
 *     ] satisfies ThemeProductField[];
 *
 * There is no default: a field the merchant left empty arrives empty, and the
 * template decides not to print it. The label and help are shown in the
 * admin, so they are written for the merchant, in French.
 */
export interface ThemeProductField {
  /** What the template reads, `model.fields.dimensions`, and the catalogue
   *  column, `field.dimensions`: a lowercase letter, then letters and digits —
   *  40 characters at most. */
  key: string;
  label: string;
  /** One sentence under the field, for what to write there. */
  help?: string;
  /** `text`: one line, whitespace collapsed. `markdown`: rendered without HTML
   *  (invariant 11), the way a description is; it takes no image. */
  format: 'text' | 'markdown';
  /** In characters, 5 000 at most. A longer value is refused at saving. */
  maxLength: number;
}

/**
 * One row of products on the home (ticket #313), declared in the theme's
 * optional `src/themes/<id>/selections.ts` — « Coffrets de Noël », « Pièces
 * uniques », « Bouquets de saison ». The merchant chooses what fills it (a
 * category or a tag, Admin → Textes du thème), and the home receives it in
 * `model.selections[key]`:
 *
 *     import type { ThemeHomeSelection } from '../../features/storefront/models';
 *     export const homeSelections = [
 *       { key: 'coffrets', label: 'Coffrets', help: 'Une catégorie ou une étiquette.', limit: 8 },
 *     ] satisfies ThemeHomeSelection[];
 *
 * Four rows at most. The label names the row in the admin and is its title on
 * the home until the merchant writes one, so it is written for both, in French.
 */
export interface ThemeHomeSelection {
  /** What the template reads, `model.selections.coffrets`: a lowercase letter,
   *  then letters and digits — 40 characters at most. */
  key: string;
  label: string;
  /** One sentence under the row in the admin, for what to put there. */
  help?: string;
  /** How many products the row shows, 1 to 12. */
  limit: number;
}

/**
 * One gallery image. `anchor` is the in-page target the thumbnails link to and
 * the variant selector points at — a `pimg_` public ID (the object key only as
 * a pre-backfill fallback), never a row ID.
 */
export interface StorefrontGalleryImage {
  anchor: string;
  hero: StorefrontImage;
  thumbnail: StorefrontImage;
  /** The photo whole, as uploaded: what `<ProductGallery lightbox>` links
   *  each frame to and opens large (ticket #320). */
  full: string;
}

/** A selectable variant. `priceCents` is present because the live price script
 *  reads it; it is display-only, and the server recomputes every total. */
export interface StorefrontVariant {
  id: string;
  label: string;
  formattedPrice: string;
  priceCents: number;
  /** This variant's announced reduction (ticket #316), as the card's. */
  compareAtPrice: string | null;
  discountPercent: number | null;
  /** This variant's « 40,00 €/kg » and « 350 g » (ticket #310), its own or
   *  its product's; null without a net quantity. */
  unitPrice: string | null;
  netQuantity: string | null;
  soldOut: boolean;
  /** Pre-selected so the form is submittable: the one the page's address
   *  names when it can be bought (`?variant=`, ticket #278), else the first
   *  in stock. */
  defaultSelected: boolean;
  /** Checked because the address named it: a choice, made by the link, so the
   *  gallery opens on its photo, where it stays on the merchant's first one
   *  for the first in stock. */
  fromAddress: boolean;
  /** Gallery anchor to scroll to when this variant is chosen; '' when none. */
  imageAnchor: string;
  /** Its value on each axis (ADR 0041); `label` is composed of them. */
  option1: string;
  option2: string | null;
}

/**
 * One axis of a product's variants (ADR 0041): « Taille » and its values, in
 * the merchant's order. `soldOut` is a value none of whose combinations can be
 * bought; `selected`, the default variant's.
 */
export interface StorefrontOptionAxis {
  position: 1 | 2;
  /** The merchant's name, « Taille »; '' when none was given. */
  name: string;
  values: Array<{ value: string; soldOut: boolean; selected: boolean }>;
}

/** A checkbox add-on layered on the line price. */
export interface StorefrontExtra {
  id: string;
  label: string;
  formattedPriceDelta: string;
  priceDeltaCents: number;
}

/**
 * A free-text field the buyer fills in — the name to embroider (ticket #125).
 * `required` and `maxLength` become the input's attributes, which only spare a
 * round trip: the server judges the text again, whatever the browser let by.
 */
export interface StorefrontCustomField {
  /** The form field the server reads, `custom:<cfld_…>`. */
  name: string;
  /** DOM id, for the label and the help text to point at. */
  inputId: string;
  label: string;
  help: string | null;
  maxLength: number;
  /** Whether it must be filled in — when it is asked at all (`extraId`). */
  required: boolean;
  /**
   * The extra (`xtra_…`, one of `extras`) the field goes with (migration
   * 0064): the controls draw it under that box, shown once it is ticked and
   * only then sent or required. null = always asked. A field whose extra the
   * product no longer offers never reaches the model.
   */
  extraId: string | null;
}

/**
 * Everything the purchase controls need, with every decision already made.
 *
 * A template must not receive stock quantities or re-derive which buttons to
 * show: `soldOut` already accounts for variant-level inventory, and
 * `showAddToCart`/`showBuyNow` already fold in the store's runtime cart and
 * buy-now toggles and whether any payment rail can actually take money.
 */
export interface ProductPurchaseModel {
  /** `prod_` public ID, submitted by both forms. */
  productId: string;
  cartAction: string;
  expressAction: string;
  hasOptions: boolean;
  soldOut: boolean;
  showAddToCart: boolean;
  showBuyNow: boolean;
  /** Merchant's name for the variant group, e.g. "Size": the first axis's. */
  variantLabel: string | null;
  /**
   * The axes (ADR 0041): none without variants, one as before, two for a
   * product sold in « M · Bleu ». With two, `ProductPurchaseForm` draws a
   * group of choices per axis and the server resolves the variant; `variants`
   * stays the list of combinations, each with its values.
   */
  options: StorefrontOptionAxis[];
  variants: StorefrontVariant[];
  extras: StorefrontExtra[];
  customFields: StorefrontCustomField[];
}

/** Metadata the ROUTE emits. Never handed to a template: escaping and canonical
 *  correctness are not presentation decisions. */
export interface ProductSeoModel {
  title: string;
  /** The merchant's title for search engines (ticket #216), used as it stands;
   *  null = derived from `title`. */
  seoTitle: string | null;
  /** The merchant's description, else the description's first words. */
  description: string | null;
  /** Root-relative image path for the social card. */
  imagePath: string;
  /** Serialized JSON-LD, already escaped for embedding in a script tag. */
  jsonLd: string;
  /** The page's BreadcrumbList (ticket #279), serialized the same way. */
  breadcrumbJsonLd: string;
}

export interface ProductDetailModel {
  id: string;
  name: string;
  /** Root-relative product URL, the same string as this product's card `href`
   *  (ticket #84): a theme that keys its own data by product reads the same
   *  key on the card and on the page, and a renamed product keeps it. */
  href: string;
  /** Raw Markdown source (also what the catalog API returns). */
  description: string | null;
  /** Rendered, sanitized HTML (renderMarkdown: raw HTML escaped, schemes
   *  filtered). Themes show THIS, inside their .markdown-content prose styles —
   *  never the raw source. */
  descriptionHtml: string | null;
  /** Lowest variant price when they differ, else the product price. */
  formattedPrice: string;
  /** Raw minor units for the live price script; display-only. */
  priceCents: number;
  currency: string;
  /** True when variants disagree on price, so the header reads "from …". */
  priceVaries: boolean;
  /** The announced reduction of the price shown (ticket #316), as the card's;
   *  the page's script follows the chosen variant's. */
  compareAtPrice: string | null;
  discountPercent: number | null;
  /** The card's rule (ticket #310): set when every purchasable unit agrees.
   *  The page's script then follows the chosen variant's own. */
  unitPrice: string | null;
  netQuantity: string | null;
  soldOut: boolean;
  /** Low-stock nudge, already gated: never set for a product with variants. */
  lowStock: boolean;
  digitalDelivery: boolean;
  /** The merchant's tags (ticket #159): slugs the theme reads — `non-cousu`
   *  hides a "cousu main" line on a theme that says so. Empty for none. */
  tags: string[];
  categories: StorefrontLink[];
  /** More than one image means the gallery renderer; one or none is the single
   *  hero. The distinction is the template's to make. */
  images: StorefrontGalleryImage[];
  /** Hero for the single-image case, already resolved. */
  heroImage: StorefrontImage;
  related: ProductCardModel[];
  /** Where "back to shop" goes — the catalog, wherever the merchant put it. */
  backHref: string;
  /** Validated message from ?error=, or null. */
  error: string | null;
  /**
   * The texts the theme declares in its `texts.ts` (ticket #225) — the line
   * under the price, the delivery and payment fold: the same record as the
   * shell's, every declared key present, `{}` for a theme that declares none.
   */
  texts: Record<string, ThemeText>;
  /**
   * The product's technical sheet (ticket #309): every field the theme
   * declares in its `productFields.ts`, by key, `{ text: '', html: null }`
   * where the merchant wrote nothing — the template skips an empty one. A
   * `markdown` field arrives rendered in `html`. `{}` for a theme that
   * declares none.
   */
  fields: Record<string, ThemeText>;
}

/**
 * A merchant-authored content page.
 *
 * `html` is ALREADY rendered from Markdown and sanitized. A template embeds it
 * and does not parse, re-sanitize, or transform it: the trusted-HTML boundary
 * is upstream, and moving any part of it into an editable file would move the
 * XSS surface with it.
 */
export interface ContentPageModel {
  title: string;
  /** Rendered, sanitized page body. */
  html: string;
  /** Layout preset key, exposed as a data attribute so presets can target it. */
  layout: string;
  /** Inline custom properties for the preset's measure and title alignment. */
  layoutStyle: string;
}

/**
 * A page model a theme declares (ticket #205, ADR 0031) in its optional
 * `src/themes/<id>/pageModels.ts`, drawn by `src/themes/<id>/pages/<key>.astro`:
 *
 *     import type { ThemePageModel } from '../../features/storefront/models';
 *     export const pageModels = [
 *       {
 *         key: 'marque',
 *         label: 'La marque',
 *         help: 'Une accroche, puis l’histoire de la marque.',
 *         body: { label: 'L’histoire' },
 *         zones: [
 *           { key: 'accroche', label: 'Accroche', format: 'text', maxLength: 160 },
 *         ],
 *       },
 *     ] satisfies ThemePageModel[];
 *
 * The labels and helps are shown in the editor, so they are written for the
 * merchant, in French. The layout is the template's: the merchant picks the
 * model and writes in its zones, nothing more.
 */
export interface ThemePageModel {
  /** The model's name in the database and its template's file name,
   *  `pages/<key>.astro`: lowercase letters, digits and inner hyphens. */
  key: string;
  label: string;
  /** One sentence under the model's choice in the editor. */
  help?: string;
  /** The page's own text, its body: every model has one. */
  body: { label: string; help?: string };
  /** The other zones, in the editor's order. */
  zones: ThemePageZone[];
}

/** A zone: one text, or a list of entries the merchant adds, removes and orders. */
export type ThemePageZone = ThemePageTextZone | ThemePageListZone;

/** One text of the page, beside its body. */
export interface ThemePageTextZone {
  /** What the template reads, `model.zones['accroche']`. */
  key: string;
  label: string;
  help?: string;
  /** `text`: one line, whitespace collapsed. `markdown`: rendered like the body. */
  format: 'text' | 'markdown';
  /** In characters, 20 000 at most. A longer text is refused at saving. */
  maxLength: number;
}

/** Entries of the same shape: a shop's points of sale, its workshops. */
export interface ThemePageListZone {
  /** What the template reads, `model.lists['points']`. */
  key: string;
  label: string;
  help?: string;
  /** What one entry is called in the editor: « Point de vente ». */
  itemLabel: string;
  /** 50 at most. */
  maxItems: number;
  /** The fields of one entry, `entry['nom']`; the first names the entry in
   *  the editor. */
  fields: ThemePageField[];
}

/** One field of a list's entry. */
export interface ThemePageField {
  key: string;
  label: string;
  help?: string;
  format: 'text' | 'markdown';
  /** In characters, 20 000 at most. */
  maxLength: number;
}

/**
 * A page drawn by its theme's model. What a `ContentPage` gets, plus every
 * zone the model declares: `{ text, html }` like a theme text, `html` being
 * the Markdown rendered and sanitized upstream exactly as the body is (null
 * for a `text` zone, '' for an empty `markdown` one). A list arrives in the
 * merchant's order, each entry with every declared field.
 */
export interface ModelPageModel extends ContentPageModel {
  /** The model's key. */
  model: string;
  zones: Record<string, ThemeText>;
  lists: Record<string, Array<Record<string, ThemeText>>>;
}

/** The fields of the contact form, as the visitor typed them. */
export interface ContactFormValues {
  name: string;
  email: string;
  phone: string;
  reason: string;
  message: string;
}

/**
 * The contact form under the merchant's chosen page (ADR 0025). Rendered by
 * the page route under the theme's ContentPage, so a theme frames the page and
 * its tokens style the form, without any template having to know it exists.
 *
 * `errors` and `formError` are sentences already in French: the control
 * prints them, it does not choose them.
 */
export interface ContactFormModel {
  /** Where the form posts: the page's own path. */
  action: string;
  /** The reasons on offer, in the merchant's order. */
  reasons: string[];
  /** What the visitor typed, handed back after a refusal; empty at first. */
  values: ContactFormValues;
  /** One sentence per refused field. */
  errors: Partial<Record<keyof ContactFormValues, string>>;
  /** A refusal that belongs to no field: the challenge, the provider. */
  formError: string | null;
  /** The message went: the confirmation replaces the form. */
  sent: boolean;
}
