import type { D1Database } from '@cloudflare/workers-types';
import { normalizeTimeZone } from './timeZone';
import {
  parseRuntimeShippingConfig,
  type ParsedRuntimeShippingConfig,
} from '../shipping/settings';
import { defaultWeightUnit, isWeightUnit, type WeightUnit } from '../shipping/weight';
import { parseHoldDays } from '../payments/bankTransfer.ts';
import { parseUmamiSettings, type UmamiSettings } from '../audience/umami.ts';
import { parseDayRange, parseReturnPolicy, parseSameAs, type DayRange, type ReturnPolicy } from '../seo/merchant.ts';
import { parseSeller, type SellerIdentity } from '../invoices/seller.ts';
import { DEFAULT_PREFIXES, isValidPrefix } from '../invoices/number.ts';

/**
 * Runtime settings — the small set of values the setup wizard persists to D1 so
 * they can change without a redeploy. Everything else stays build-time config.
 * Reads here OVERLAY env/config defaults; absence means "use the default".
 */

/** Keys we store. Kept narrow on purpose — most config remains build-time. */
export type SettingKey =
  | 'setup_complete' // '1' once the wizard has been finished
  | 'store_name' // overrides config.storeName
  | 'time_zone' // IANA zone for store/admin date display; absent = config/env default
  | 'stripe_webhook_secret' // captured by webhook auto-registration (env wins if set)
  | 'payment_methods_disabled' // CSV of payment methods the admin switched off
  | 'cart_enabled' // '0' = cart/checkout off (browse-only catalog); absent = on
  | 'buy_now_enabled' // '0' = hide "Buy now" (cart-only purchase); absent = on
  | 'order_comment_enabled' // '1' = the buyer may leave a comment before paying (ADR 0028); absent = off
  | 'search_provider' // 'fts' | 'vector' — overrides config/SEARCH_PROVIDER; absent = default
  // Runtime overrides of build-time config toggles ('1'/'0'; absent = inherit config).
  | 'discounts_enabled' // overrides config.discounts.enabled
  | 'tax_enabled' // overrides config.tax.enabled
  | 'accounts_enabled' // overrides config.features.accounts
  | 'image_optimize' // overrides config.images.optimizeOnUpload
  | 'image_delivery' // 'cloudflare' = responsive on-demand transforms; absent = originals
  | 'shipping_enabled' // LEGACY: overrides config.shipping.enabled. Only consulted while no shipping_config document exists.
  | 'shipping_config' // the merchant-managed shipping document (JSON; see features/shipping/settings.ts)
  | 'weight_unit' // 'g' | 'kg' | 'oz' | 'lb' — Admin input/display unit; storage is always grams
  | 'ship_from' // JSON ShipFrom — the sender on a label (read at label time, not in locals)
  | 'parcel_default' // JSON {length,width,height} — remembered box dimensions for label purchase
  | 'boxtal_environment' // 'live' = Boxtal production; absent = its sandbox (keys open one or the other, never both)
  | 'boxtal_offers' // JSON array of the home offer codes the merchant retained (features/shipping/boxtal/offers.ts)
  | 'boxtal_content' // the nature of contents every parcel declares (content:v1:<code>)
  | 'admin_password_hash' // PBKDF2 hash of the admin password (set at setup). NOT in StoreSettings — read only by the auth layer, never loaded into locals.
  // Integrations configured in the admin dashboard (non-secret halves; the keys
  // live encrypted in the vault — see features/secrets/store.ts).
  | 'email_enabled' // '0' = order/login email off; absent = on
  | 'email_provider' // 'resend' | 'cloudflare'; absent = resend
  | 'logo_image_key' // media image_key shown instead of the text store name; absent = text
  | 'home_page' // what / renders: 'page:<id>' | 'product:<id>'; absent = the catalog list
  | 'home_seo_title' // the catalog home's title for search engines (ticket #216); absent = the store name
  | 'home_seo_description' // its description; absent = the shell's default sentence
  | 'featured_product' // id of the product the catalog model puts forward (ticket #164); absent = the newest in stock
  | 'announcement' // storefront announcement bar text; absent/empty = bar hidden
  | 'announcement_href' // optional link for the announcement bar
  | 'email_from' // sender address; absent = build-time default
  | 'store_url' // origin last seen serving a settlement, so the cron can build order links
  | 'email_from_name' // sender display name; absent = store name
  | 'email_notify_to' // owner "new order" alert recipient; absent = store.config.ts notifyTo
  | 'turnstile_enabled' // '1' = bot challenge on (admin login + customer sign-in); absent = off
  | 'turnstile_site_key' // Turnstile public sitekey
  | 'payment_provider' // 'stripe' | 'lightning' | 'opennode' | 'bank_transfer' | 'demo'; absent = stripe
  | 'lightning_backend' // 'phoenixd' | 'lnbits'; absent = phoenixd
  | 'lnbits_url' // LNbits node URL (the invoice/read key is in the vault)
  | 'phoenixd_url' // phoenixd node URL (the password is in the vault)
  | 'opennode_api_url' // OpenNode API base override (testnet); absent = live default
  // The merchant's own account, shown to every buyer who pays by transfer
  // (ADR 0023). Not secrets: an IBAN is printed on every invoice.
  | 'bank_transfer_iban' // electronic form, no spaces
  | 'bank_transfer_bic' // optional
  | 'bank_transfer_holder' // the account holder's name, as the bank knows it
  | 'bank_transfer_days' // days the stock stays held; absent = 8
  // The contact form (ADR 0025): sent by e-mail, never stored.
  | 'contact_page' // id of the published page the form sits under; absent = no form
  | 'contact_to' // its recipient; absent = the order alerts' recipient
  | 'contact_reasons' // the reasons offered, one per line; absent = the catalog's defaults
  // Audience measurement by Umami (ADR 0034): both or neither; absent = off.
  | 'umami_script_url' // the tracker's https address
  | 'umami_website_id' // the website ID Umami gave the shop
  // What the structured data says of the shop (ticket #279, features/seo/merchant.ts); absent = nothing said.
  | 'same_as' // its pages on other sites, one https address per line
  | 'handling_days' // preparation before dispatch, working days, `min,max`
  | 'return_policy' // `days,customer|free`
  // The numbered invoice (ADR 0036): who sells, and how the numbers start.
  | 'invoice_seller' // JSON SellerIdentity (features/invoices/seller.ts); absent = not in service
  | 'invoice_prefix' // the invoices' prefix; absent = 'F'. Fixed once an invoice exists.
  | 'credit_note_prefix' // the credit notes' prefix; absent = 'AV'
  | `enc:${string}`; // AES-GCM-encrypted secret (see features/secrets/store.ts), e.g. 'enc:stripe_secret_key'. Never loaded as plaintext into locals.

/** The storefront features that can be flipped at runtime (default on). */
export type FeatureKey = 'cart_enabled' | 'buy_now_enabled';

export interface StoreSettings {
  setupComplete: boolean;
  storeName: string | null;
  /** Runtime IANA time zone, or null to use TIME_ZONE / UTC. */
  timeZone: string | null;
  stripeWebhookSecret: string | null;
  /** Methods the admin disabled at runtime. A method is offered iff it's both
   *  configured (keys present) AND not in this list. Empty = nothing disabled. */
  disabledPaymentMethods: string[];
  /** Add-to-cart + checkout available (default true). Off → browse-only catalog. */
  cartEnabled: boolean;
  /** "Buy now" instant-checkout button shown (default true). Requires cartEnabled. */
  buyNowEnabled: boolean;
  /** The comment field of the cart, Buy now and /checkout (ADR 0028). Default
   *  OFF: a core upgrade does not add a field to a shop's checkout unasked. */
  orderCommentEnabled: boolean;
  /** Search backend chosen at runtime, or null to use the build-time default
   *  (config.search.provider / SEARCH_PROVIDER). */
  searchProvider: 'fts' | 'vector' | null;
  /** Payment-secret names (e.g. 'stripe_secret_key') the admin has stored encrypted
   *  in D1 — i.e. names with a non-empty `enc:` row. Lets the storefront know a key
   *  is configured WITHOUT decrypting it. Env-var fallbacks are checked separately
   *  (see features/secrets/store.ts → hasSecret). */
  configuredSecrets: string[];
  /** Order/login email on (default true; a no-op until a provider key is set). */
  emailEnabled: boolean;
  /** Email backend: 'resend' (free) or 'cloudflare' (paid send_email binding). */
  emailProvider: 'resend' | 'cloudflare';
  /** Sender address / display name, or null to use the build-time defaults. */
  /** Header logo object key, or null to render the store name as text. Stores the
   *  immutable key rather than a media id so the layout renders it without a
   *  second D1 lookup. */
  logoImageKey: string | null;
  /** What `/` renders: 'page:<id>', 'product:<id>', or null for the catalog
   *  list. Stored as an id so renaming the target cannot break it. */
  homePage: string | null;
  /** What a search engine shows of `/` while it renders the catalog list
   *  (ticket #216), or null for the derived title and description. A page or
   *  product chosen as home page carries its own. */
  homeSeoTitle: string | null;
  homeSeoDescription: string | null;
  /** The product the merchant puts forward on the catalog (ticket #164), or
   *  null for the automatic choice. An id, like the home page: a renamed
   *  product keeps it. Resolved at read time — an inactive or deleted one
   *  falls back, it never errors. */
  featuredProductId: number | null;
  /** Announcement bar message, or null to hide the bar entirely. The message IS
   *  the on/off switch — an empty value deletes the row, so there is no separate
   *  enabled flag to fall out of sync with it. */
  announcement: string | null;
  /** Optional destination making the whole announcement bar clickable. */
  announcementHref: string | null;
  emailFrom: string | null;
  emailFromName: string | null;
  emailNotifyTo: string | null;
  // Nullable = inherit the build-time config default (resolve at the consumer).
  discountsEnabled: boolean | null;
  taxEnabled: boolean | null;
  accountsEnabled: boolean | null;
  imageOptimize: boolean | null;
  /** Product-image delivery. Original is the safe, zero-configuration default. */
  imageDelivery: 'original' | 'cloudflare';
  /** LEGACY on/off switch. Consulted only when `shippingConfig` is absent — a
   *  saved document owns `enabled` itself. */
  shippingEnabled: boolean | null;
  /** The complete parse state, not a nullable config: absent (inherit build-time)
   *  and invalid (fail closed) must stay distinguishable, and the invalid case
   *  carries the raw value the Admin replacement flow needs. */
  shippingConfig: ParsedRuntimeShippingConfig;
  /** Unit the Admin forms read and write. Storage is always integer grams. */
  weightUnit: WeightUnit;
  /** Turnstile bot challenge on (admin login + customer sign-in). Default off. */
  turnstileEnabled: boolean;
  /** Turnstile public sitekey, or null. (The secret lives in the vault.) */
  turnstileSiteKey: string | null;
  /** Default payment rail (Réglages → Paiements). Default 'stripe'. */
  paymentProvider: 'stripe' | 'lightning' | 'opennode' | 'bank_transfer' | 'demo';
  /** Self-hosted Lightning node (when provider/rail is lightning). Default 'phoenixd'. */
  lightningBackend: 'phoenixd' | 'lnbits';
  /** Lightning node URLs, or null. (The key/password live in the vault.) */
  lnbitsUrl: string | null;
  phoenixdUrl: string | null;
  /** OpenNode API base override (testnet), or null for the live default. */
  opennodeApiUrl: string | null;
  /** The merchant's account a transfer is paid into (features/payments/bankTransfer.ts).
   *  The rail is open while the holder and a valid IBAN are both set. */
  bankTransferIban: string | null;
  bankTransferBic: string | null;
  bankTransferHolder: string | null;
  /** Days the stock stays held while a transfer travels (1 to 30, default 8). */
  bankTransferDays: number;
  /** The page the contact form sits under (features/contact/policy.ts), or null:
   *  no form. An id, not a slug, like the home page: a renamed page keeps it. */
  contactPageId: number | null;
  /** The form's recipient, or null for the order alerts' one. */
  contactTo: string | null;
  /** The reasons the merchant wrote, in order, or null for the defaults. */
  contactReasons: string[] | null;
  /** Umami's tracker and the shop's website ID (ADR 0034), or null: no
   *  measurement. Null too when either stored value is missing or invalid, so
   *  a half-written configuration never loads a script. */
  umami: UmamiSettings | null;
  /** The shop's pages on other sites, for `sameAs` (ticket #279). */
  sameAs: string[];
  /** Working days between the order and dispatch, or null when never said. */
  handlingDays: DayRange | null;
  /** What the shop accepts back, or null when never said. */
  returnPolicy: ReturnPolicy | null;
  /** The seller as invoices name it (ADR 0036), or null when never saved.
   *  Complete or not: `sellerIsComplete` judges it. */
  invoiceSeller: SellerIdentity | null;
  /** The invoices' and credit notes' prefixes ('F', 'AV' by default). */
  invoicePrefix: string;
  creditNotePrefix: string;
}

/** One setting value, or null if unset. */
export async function getSetting(db: D1Database, key: SettingKey): Promise<string | null> {
  const row = await db
    .prepare('SELECT value FROM settings WHERE key = ?')
    .bind(key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

/** Upsert a setting (empty/undefined value deletes it → falls back to the default). */
export async function setSetting(
  db: D1Database,
  key: SettingKey,
  value: string | null | undefined,
): Promise<void> {
  if (value == null || value === '') {
    await db.prepare('DELETE FROM settings WHERE key = ?').bind(key).run();
    return;
  }
  await db
    .prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`,
    )
    .bind(key, value)
    .run();
}

/** The single settings read. Exported so middleware can put it in a batch
 *  alongside the footer's page links without duplicating the SQL. */
export const STORE_SETTINGS_SQL = 'SELECT key, value FROM settings';

/** All overlay settings in one read (used by middleware to populate locals). */
export async function getStoreSettings(db: D1Database): Promise<StoreSettings> {
  const { results } = await db.prepare(STORE_SETTINGS_SQL).all<{
    key: string;
    value: string;
  }>();
  return parseStoreSettings(results ?? []);
}

/** Rows → settings. Split from the query so a batched read parses identically. */
export function parseStoreSettings(
  results: Array<{ key: string; value: string }>,
): StoreSettings {
  const map = new Map((results ?? []).map((r) => [r.key, r.value]));
  return {
    setupComplete: map.get('setup_complete') === '1',
    storeName: map.get('store_name') ?? null,
    timeZone: normalizeTimeZone(map.get('time_zone')),
    stripeWebhookSecret: map.get('stripe_webhook_secret') ?? null,
    disabledPaymentMethods: (map.get('payment_methods_disabled') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    cartEnabled: map.get('cart_enabled') !== '0',
    buyNowEnabled: map.get('buy_now_enabled') !== '0',
    orderCommentEnabled: map.get('order_comment_enabled') === '1',
    searchProvider: map.get('search_provider') === 'vector' ? 'vector'
      : map.get('search_provider') === 'fts' ? 'fts'
      : null,
    configuredSecrets: (results ?? [])
      .filter((r) => r.key.startsWith('enc:') && r.value)
      .map((r) => r.key.slice(4)),
    emailEnabled: map.get('email_enabled') !== '0',
    emailProvider: map.get('email_provider') === 'cloudflare' ? 'cloudflare' : 'resend',
    logoImageKey: map.get('logo_image_key') ?? null,
    homePage: map.get('home_page') ?? null,
    homeSeoTitle: map.get('home_seo_title') ?? null,
    homeSeoDescription: map.get('home_seo_description') ?? null,
    featuredProductId: positiveId(map.get('featured_product')),
    announcement: map.get('announcement') ?? null,
    announcementHref: map.get('announcement_href') ?? null,
    emailFrom: map.get('email_from') ?? null,
    emailFromName: map.get('email_from_name') ?? null,
    emailNotifyTo: map.get('email_notify_to') ?? null,
    discountsEnabled: map.get('discounts_enabled') == null ? null : map.get('discounts_enabled') === '1',
    taxEnabled: map.get('tax_enabled') == null ? null : map.get('tax_enabled') === '1',
    accountsEnabled: map.get('accounts_enabled') == null ? null : map.get('accounts_enabled') === '1',
    imageOptimize: map.get('image_optimize') == null ? null : map.get('image_optimize') === '1',
    imageDelivery: map.get('image_delivery') === 'cloudflare' ? 'cloudflare' : 'original',
    shippingEnabled: map.get('shipping_enabled') == null ? null : map.get('shipping_enabled') === '1',
    // Parsed from the rows we already have — no extra query, and the storefront
    // never has to decide what a malformed document means on its own.
    shippingConfig: parseRuntimeShippingConfig(map.get('shipping_config')),
    weightUnit: isWeightUnit(map.get('weight_unit'))
      ? (map.get('weight_unit') as WeightUnit)
      : defaultWeightUnit(normalizeTimeZone(map.get('time_zone'))),
    turnstileEnabled: map.get('turnstile_enabled') === '1',
    turnstileSiteKey: map.get('turnstile_site_key') ?? null,
    paymentProvider:
      map.get('payment_provider') === 'lightning' ? 'lightning'
      : map.get('payment_provider') === 'opennode' ? 'opennode'
      : map.get('payment_provider') === 'bank_transfer' ? 'bank_transfer'
      : map.get('payment_provider') === 'demo' ? 'demo'
      : 'stripe',
    lightningBackend: map.get('lightning_backend') === 'lnbits' ? 'lnbits' : 'phoenixd',
    lnbitsUrl: map.get('lnbits_url') ?? null,
    phoenixdUrl: map.get('phoenixd_url') ?? null,
    opennodeApiUrl: map.get('opennode_api_url') ?? null,
    bankTransferIban: map.get('bank_transfer_iban') ?? null,
    bankTransferBic: map.get('bank_transfer_bic') ?? null,
    bankTransferHolder: map.get('bank_transfer_holder') ?? null,
    bankTransferDays: parseHoldDays(map.get('bank_transfer_days')),
    contactPageId: positiveId(map.get('contact_page')),
    contactTo: map.get('contact_to') ?? null,
    contactReasons: lines(map.get('contact_reasons')),
    umami: parseUmamiSettings(map.get('umami_script_url'), map.get('umami_website_id')),
    sameAs: parseSameAs(map.get('same_as')),
    handlingDays: parseDayRange(map.get('handling_days')),
    returnPolicy: parseReturnPolicy(map.get('return_policy')),
    invoiceSeller: parseSeller(map.get('invoice_seller')),
    invoicePrefix: prefix(map.get('invoice_prefix'), DEFAULT_PREFIXES.invoice),
    creditNotePrefix: prefix(map.get('credit_note_prefix'), DEFAULT_PREFIXES.credit_note),
  };
}

/** A stored prefix, or the default when absent or not one. */
function prefix(value: string | undefined, fallback: string): string {
  return value && isValidPrefix(value) ? value : fallback;
}

/** A stored row id, or null when absent or not one. */
function positiveId(value: string | undefined): number | null {
  const id = Number(value);
  return value && Number.isInteger(id) && id > 0 ? id : null;
}

/** A stored list, one entry per line, or null when nothing is left of it. */
function lines(value: string | undefined): string[] | null {
  const entries = (value ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return entries.length > 0 ? entries : null;
}

/**
 * Flip a storefront feature on/off. Stored only when OFF ('0') — enabling deletes
 * the row so the default (absent = on) takes over and the table stays tidy.
 */
export async function setFeatureEnabled(
  db: D1Database,
  key: FeatureKey,
  enabled: boolean,
): Promise<void> {
  await setSetting(db, key, enabled ? null : '0');
}

/**
 * Flip one payment method on/off at runtime. Stored as the set of DISABLED
 * methods (so the default — empty — means "offer everything that's configured").
 */
export async function setPaymentMethodDisabled(
  db: D1Database,
  method: string,
  disabled: boolean,
): Promise<void> {
  const current = (await getSetting(db, 'payment_methods_disabled')) ?? '';
  const set = new Set(
    current
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
  if (disabled) set.add(method);
  else set.delete(method);
  // Empty string → setSetting deletes the row → back to the "nothing disabled" default.
  await setSetting(db, 'payment_methods_disabled', [...set].join(','));
}
