# AGENTS.md — working on minshop

A guide for contributors and automated tooling making changes to minshop: a
small, full-Cloudflare ecommerce store (Astro 7 SSR on Workers + D1 + R2 +
Stripe / Lightning). Read this before editing. It's the map, the rules, the
recipes, and the traps. Each subsystem has its own page under `docs/agents/`
(see "Subsystem pages" below): read the matching one before working there.

## The loop (run this constantly)

```sh
nvm install 22     # REQUIRED — the supported toolchain runs on Node 22 (≥ 22.23.4)
npm run verify     # complete storefront + D1 + MCP green/red gate
```

`npm run verify` is the single signal that a change is sound: toolchain check,
secret scan, formatting floor, manifest and file-ownership gates, unit tests
(tenant isolation included), Astro diagnostics, the production build, the
deploy dry run and its size budgets, the integration suites (the security gate
included), and the MCP typecheck/deployment dry run. If it's green, the change
holds together. Run it after every meaningful edit, not just at the end.

Its parts run alone as `npm run check:*` and `npm run test:*` — `package.json`
is the list. `npm run check:format` is a floor rather than a formatter (LF,
final newline, no trailing whitespace, no tab indentation), because a
reformatted core lands as a merge conflict in every shop.

These are NOT in `verify`:

- `npm run check:secrets:history` runs the secret rules over every blob any ref
  still reaches, and every forbidden path ever tracked: a key deleted from the
  tree is in every clone made since. It refuses a shallow clone.
- `npm run check:clean-clone` re-clones HEAD into a scratch directory and builds
  there, proving the commit stands without any working-tree state. The core's
  CI runs it as its own job; run it locally before tagging a core version.
- `npm run test:browser` is Playwright against the built Worker, for everything
  a container render cannot see — `docs/agents/browser-gate.md`.
- `test/remote/` asks the same questions of a DEPLOYED shop, given as
  `BASE_URL` — `docs/agents/remote-gates.md`.

Other commands: `npm run dev` (astro dev), `npm run preview` (wrangler dev =
production mode, for testing middleware/auth), `npm run db:migrate` (local D1),
`npm test`.

### Inspecting local data: use Local Explorer, not the CLI

Any local dev server serves Cloudflare's Local Explorer: a UI at
`/cdn-cgi/explorer` and a REST API at `/cdn-cgi/explorer/api` (D1, KV, R2,
Durable Objects, Workflows; `GET` it for the OpenAPI spec). Prefer it over
`npx wrangler d1 execute --local` for reads and fixture setup — an HTTP call
instead of a process spawned each time. The D1 database id is the binding name:

```sh
curl -s localhost:4321/cdn-cgi/explorer/api/d1/database/DB/raw \
  -H 'content-type: application/json' \
  -d '{"sql":"SELECT status, COUNT(*) FROM orders GROUP BY status"}'
```

Local only and unauthenticated: never bind a dev server to a public interface.
Anything touching `--remote` still goes through wrangler. The API reports
itself as version `0.0.1`, so use it for working loops, not as the basis of a
test gate.

## Subsystem pages

| Before working on… | Read |
|---|---|
| `client/client.yaml`, resource names, `scripts/prepare-client.mjs` | `docs/agents/manifest.md` |
| `shopctl/` (provision, deploy, destroy, repo, core/fleet upgrades, monitor), publishing a core version | `docs/agents/shopctl.md` |
| `shopctl backup` / `restore` | `docs/agents/backup.md` |
| `shopctl privacy` (RGPD export and erasure) | `docs/agents/privacy.md` |
| `shopctl catalog` (CSV import) | `docs/agents/catalogue.md` |
| `scripts/gallery/` (the theme gallery's example sets and captures) | `docs/agents/gallery.md` |
| `test/browser/`, a theme's design signature | `docs/agents/browser-gate.md` |
| `test/integration/security.mjs`, headers, auth, what the Worker logs | `docs/agents/security-gate.md` |
| `test/remote/`, `.github/workflows/nightly.yml` | `docs/agents/remote-gates.md` |
| `test/scripts/tenant-isolation.test.mjs` | `docs/agents/tenant-isolation.md` |

## Customizing a cloned shop

Use the narrowest customization surface that fits the change:

1. **Admin → Settings** for runtime settings: store identity, time zone,
   storefront toggles, payment rails, email, bot protection, and search. These
   values live in D1 and apply without a deploy. Provider credentials belong
   here too, where the secret vault stores them encrypted.
2. **`src/store.config.ts`** for versioned, build-time settings: currency,
   shipping zones and rates, image dimensions, and template-only features.
   (`orderNumber` numbers only orders older than the `ord_` references: a new
   order shows its reference, whatever it says.) The address the admin's footer
   offers for help (`admin.supportEmail`) is not, as a rule: it is the agency's,
   `MINSHOP_SUPPORT_EMAIL` in the environment that deploys, which `shopctl
   deploy` passes to the Worker (a workstation without it gets the GitHub
   variable, through `gh`); set one here only for a shop someone else
   supports. Override only changed keys; never customize `src/config.ts`
   defaults directly.
3. **`src/themes/<theme>/tokens.css`** for brand colors, fonts, surfaces, and
   corner radii — each theme owns its `@theme` block. `src/styles/overrides.css`
   is a normally-empty layer applied after it. Structural styles stay in
   `src/styles/base.css`; prefer a shared token to restyling one component.
4. **`public/favicon.svg`** for the browser icon. Products, categories, images,
   and other catalog content belong in the admin, not source files.
5. Optional infrastructure bindings (image optimization, semantic search, email
   delivery) stay disabled unless the feature is configured. They come from
   `wrangler.template.jsonc`: `wrangler.jsonc` is rendered from it, and hand
   edits are lost at the next render.

Deployment-only secrets belong in the platform secret store. Never put real
credentials, customer data, payment data, personal paths, or local environment
files in the repository.

Before handing off a customized shop, run `npm run verify` and review
`git diff --check` plus `git status --short`.

## Who owns which file

A shop is a clone of a core tag that keeps receiving core updates by merge, so
every file belongs to exactly one of three owners. `scripts/path-ownership.mjs`
is the list; `npm run check:paths` fails on a path no rule covers, and
`.github/CODEOWNERS` is generated from it — edit the rules, not the file.

- **core** — the agency's. Payment, stock, auth, migrations, tooling. A shop may
  edit one, but never as an unremarked customization: each core edit is a
  divergence to re-resolve at the next upgrade.
- **client** — the merchant's. `client/`, `imports/`, `src/store.config.ts`,
  `src/styles/overrides.css`, `theme.config.json`, `public/`, the shop's own
  theme under `src/themes/`, and `.github/README.md`, its home page on GitHub
  (the core ships none). The core never edits these, which is what keeps an
  upgrade merge clean.
- **generated** — a tool's. `wrangler.jsonc`, `schemas/*.schema.json`,
  `.github/CODEOWNERS`, `.github/dependabot.yml` (rendered by `check-paths.mjs
  --write` from `scripts/dependabot.mjs`: a shop's turns version updates off,
  since its dependencies move with the core). An unexpected diff means a
  generator ran.

In a shop repository (one with `client/client.yaml`), a pull request touching a
core file needs a `core-change` label or an `Approves-core-change:` trailer —
except where the file holds exactly the content of a core release merged in the
range (`shopctl core upgrade`), which is an upgrade, not a divergence. A
generated `wrangler.jsonc` passes the same way when it is exactly what
`prepare-client.mjs` renders from the tree's template and manifest. In
this repository the gate reports but does not block — every change here is a
core change.

## The client manifest

`client/client.yaml` is a shop's non-sensitive source of truth: identity,
market, feature switches, Cloudflare names, theme. `scripts/manifest-schema.mjs`
is the authority on its shape; never hand-edit the generated
`schemas/client-1.schema.json` — run `npm run config:validate -- --write`.

- Every Cloudflare resource name is DERIVED from `cloudflare.workerName`, and a
  deployed one is qualified by its environment (ADR 0013). Two manifests may
  never claim the same identifier: nothing at runtime separates two shops' data
  (ADR 0001).
- No credential ever goes in the manifest: the schema is closed and a
  `no-credentials` rule scans the values it allows.
- The core must not name any shop: `config:validate` scans core-owned files for
  a shop's slug, display name, worker name, domain or sender. The witness shops
  live in `test/fixtures/clients/`.

Optional fields, environment names and rendering: `docs/agents/manifest.md`.

## The `shopctl` CLI

`shopctl/` is the agency tool: create a shop's repository from a core tag, then
operate it. It ships WITH the core and is versioned BY it (ADR 0009). No
dependencies, no build step — `shopctl new` has to run before a `node_modules`
exists anywhere. `npm run shopctl -- --help` lists the commands;
`docs/agents/shopctl.md` is the detail.

Four rules hold for every command, present and future:

- **wrap, never reimplement.** `config validate` calls
  `scripts/check-manifest.mjs`, `doctor` calls `scripts/check-toolchain.mjs`.
  Two implementations of one gate eventually disagree, and the operator
  believes the CLI.
- **exit codes are the contract** (0 ok, 2 usage, 3 bad value, 4 missing
  prerequisite, 5 external command, 6 produced-then-refused). A code never
  changes meaning; a new failure mode takes a new code.
- **no secret on the command line.** A credential-shaped argument is refused,
  every relayed line goes through `redact()`, and secrets the CLI generates go
  to wrangler on STDIN, never returned, logged or written. One value is the
  exception, by ADR 0032: the one-time admin token `admin token` shows once
  (`Reporter.reveal()`) — single-use, fifteen minutes, only its digest stored.
- **nothing that touches an account is defaulted.** `provision` and `deploy`
  refuse to run without `--env`; `deploy --env production` refuses without
  `--yes`; the Cloudflare account is never guessed, and two sources that
  disagree stop the run. `environmentAccount()` in `scripts/manifest.mjs` is the
  one answer to "which account is this environment on".

`docs/operations/` holds one runbook per incident and the client exit
procedure. A runbook names real commands; when you change one of them (a flag,
a table, a route), change the runbook in the same commit.

## Architecture in one screen

**Feature folders (vertical slices).** Each owns its data access, types, and
components. Deleting a folder still builds.

```
src/
  config.ts              SCHEMA + DEFAULTS (upstream-owned). getConfig() = source of truth.
  store.config.ts        build-time shop overrides, deep-merged on top
  styles/overrides.css   post-theme override layer (normally empty; theme tokens live in themes/<theme>/tokens.css)
  middleware.ts          admin auth gate (fail-closed)
  env.d.ts               Cloudflare.Env binding/secret types
  layouts/               Layout.astro (storefront), AdminLayout.astro
  features/
    products/  db · form · image · ProductForm.astro · sort · search · stock · slug
               customization (the buyer's free text, pure) · customFields (its fields, admin editor)
               options (two variant axes: values, label, generator, swatch axis; pure; ADR 0041)
               variantForm (the variant editor's axes, judged; pure) · variants · cardVariants
               netQuantity (net quantity, price per kilo or litre; pure, twin in the catalogue)
               sale (a reduction, its 30-day reference; pure) · saleForm · saleDb · saleContext (today) · ProductSaleSection
    orders/    db · number · reservations (atomic checkout stock holds)
    payments/  provider (port) · stripe · opennode · lightning-provider · index (factory)
               bankTransfer (IBAN, reference, delay; pure) · bank-transfer-provider
               bankTransferStore (the transfers awaited) · bankTransferNotify (their e-mails)
               lightning/  backend (port) · phoenixd · lnbits · index · rate · pending
    shipping/  calculator (zones + ShippingCalculator port) · provider (label, relay-point, quote ports)
               postalCodes (a rate's codes or prefixes, local delivery; pure; ticket #317)
               calendar (a rate's hours, lead, quota; pure) · slots (the days and slots, a slot judged; pure)
               slotStore (a slot's places counted in D1; ADR 0042)
               recipient (the phone checkout asks once Boxtal buys the labels)
               relay (the point /checkout lists: cached search, served-code check, snapshot)
               labels (Shippo, disabled: ADR 0020) · labelStore (label state machine)
               boxtal/  v3 · quote (v1) · offers · contents · orderLabel (the order page's steps) · index
    storage/   provider (port) · r2 · index (factory)
    email/     provider (port) · resend · cloudflare · index (factory) · orderConfirmation
    search/    provider (port) · fts · vector · index (factory) · query
    i18n/      locale (leaf constants) · messages (fr catalog) · index (t/tn) · format
               spaces (one-line fold that keeps the no-break spaces; leaf)
    legal/     terms (consent gate) · vat (TTC split)
               alcohol (age box, banner, health message; ADR 0039) · AgeConfirmation · AlcoholBanner · HealthMessage
    auth/      access (CF Access JWT) · session (admin login cookie) · turnstile · Turnstile.astro
               adminToken (one-time agency token, /admin/token; ADR 0032)
    settings/  db (runtime settings) · availability · home · timeZone
    secrets/   store (provider keys, encrypted in D1) · crypto
    http/      origin · securityHeaders (twin of public/_headers)
    observability/  logSafe
    catalog/   serialize · http  (public API shapes for /api/products)
    contact/   form (fields and rules, pure) · policy (where, to whom) · index (send; ADR 0025)
    maps/      place (the ```carte block, pure) · tiles (Web Mercator, pure) · render (its HTML)
               relay (to the tile server) · serve (edge cache + relay; ADR 0029)
    themeTexts/  slots (a theme's declared texts: rules, form, resolution; pure) · active (the theme's texts.ts) · db
               request (this request's texts, resolved once for the shell, the home and the product page)
    pageModels/  declaration (a theme's page models: rules; pure) · zones (stored, form, resolution; pure)
               active (the theme's pageModels.ts + pages/*.astro) · PageZoneFields (the editor's zones)
    titleMarks/  marks (a theme's title codes: rules, plainTitle; pure) · active (the theme's titles.ts)
    themeFonts/  fonts (the fonts a theme preloads: rules; pure) · active (the theme's fonts.ts; ticket #321)
    productFields/  fields (a theme's technical-sheet fields: rules, stored JSON, form, resolution; pure)
               active (the theme's productFields.ts) · ProductFieldsSection (the product form's; ADR 0038)
    homeSelections/  selections (a theme's home rows: rules, form, resolution; pure) · active (the theme's selections.ts)
               db (the merchant's choices, each row's products in the home's batch; ticket #313)
    adminGuide/  guide (chapters → HTML, anchors, order; pure) · content (the build's chapters) · GuidePanel
               chapters/<section>.md (the core's; a shop's own in client/guide/*.md)
    adminShell/  footer (core version, support link)
    brand/     brand (the SolistaShop mark: the e-mails' icons, their fixed addresses; pure) · images (their bytes)
               assets (the admin's favicon, logo, app icons) · mark · SolistaShopMark (the logo in a theme's ink; ticket #350)
    discounts/  code (the rule, pure) · db (rows, uses counted) · form · cookie · DiscountCodeField
    giftCards/  card (spend, VAT base, last day, code; pure) · db (cards, ledger, balance) · settlement (issue, spend)
               codeField (one field, two slots) · cookie (ADR 0040)
    audience/  umami (Umami's two settings, the pages it may measure; pure) · beforeSend (its hook, client)
               UmamiTracker (the tracker tag; ADR 0034)
    mobile/    photo (size, file name; pure) · tray (the photos kept on the phone; pure) · form · stock (the two gestures)
               products (the section's queries) · respond · manifest · icons · CaptureTray (Admin → Mobile; ADR 0037)
    storefront/  models (every template's contract) · catalog · productCard · productDetail · shell
               listingPages (the category and search pages' models) · activeListingPages · templates/ (the core's; ticket #312)
    cache/ cart/ categories/ customers/ digitalDelivery/ ids/ media/ navigation/
    pages/ refunds/ seed/
  pages/
    index, products/[slug], categories/[slug], pages/[slug], search, cart, checkout
    product/[slug], category/[slug] — 301s to the plural URLs; keep indefinitely
    pay/[publicId] (Lightning invoice page), order/[token] (confirmation)
    admin/ (CRUD UI, login, logout)
    api/ (cart, webhook, admin/*; checkout — form OR JSON {items} → checkout_url;
          products, products/[slug] — public machine-readable catalog)
    images/[...key] (serves R2), sitemap.xml, robots.txt
    map-tiles/[slug]/[z]/[x]/[y] (a published page's map tiles, relayed; ADR 0029)
    brand/[file] (the e-mails' SolistaShop icons, fixed addresses; ticket #350)
```

**Ports & adapters (the seams).** Routes depend on interfaces, never on a vendor.
To swap/add a provider, write one adapter file + wire the factory:

| Port | Where | Factory | Adapters |
|---|---|---|---|
| `PaymentProvider` | `payments/provider.ts` | `payments/index.ts` | stripe, opennode, lightning, bank transfer |
| `LightningBackend` | `payments/lightning/backend.ts` | `payments/lightning/index.ts` | phoenixd, lnbits |
| `ShippingCalculator` | `shipping/calculator.ts` | (config-rates) | carrier rates (future) |
| `LabelProvider`, `PickupPointProvider`, `ShippingQuoteProvider` | `shipping/provider.ts` | `shipping/boxtal/index.ts` | boxtal (v3; the quote on v1, optional) |
| `StorageProvider` | `storage/provider.ts` | `storage/index.ts` | r2 |
| `EmailProvider` | `email/provider.ts` | `email/index.ts` | resend, cloudflare |
| `SearchProvider` | `search/provider.ts` | `search/index.ts` | fts, vector (Workers AI + Vectorize) |

**Bindings.** Access Cloudflare bindings via `import { env } from 'cloudflare:workers'`
(typed by `Cloudflare.Env` in `env.d.ts`). Never `Astro.locals.runtime.env`
(removed in Astro v6). D1 = `env.DB`, R2 = `env.BUCKET`.

## The French core

The storefront is French, and single-locale on purpose: `client.locale` in the
manifest is an enum with one value, and widening it is a schema-version decision
(ADR 0008). `src/features/i18n/` is where that lives.

```ts
import { t, tn } from '../features/i18n';
t('product.addToCart');                        // "Ajouter au panier"
t('order.total', { montant: formatPrice(x) }); // named {placeholders}, never positional
tn('cart.items.one', 'cart.items.other', n);   // fr puts 0 in the singular
```

`messages.ts` is the catalog AND the type: `MessageKey` is derived from it, so a
key that isn't there doesn't compile, and a second locale declared
`LocaleCatalog` can't omit one (`test/i18n/` compiles two broken fixtures to
prove it still fails). What the compiler can't see — typographic apostrophes, the narrow
no-break space (U+202F) before `? ! ; :`, accents — `messages.test.ts` asserts.
`locale.ts` is a LEAF with no imports, so pure code like `money.ts` can format
in `fr-FR`. Store-owned templates may import the catalog directly — it's the
fourth entry on the storefront boundary allowlist, beside models and controls.

The **admin is French too** (ADR 0018, which replaced ADR 0011's English
admin): `AdminLayout` declares the storefront's `lang`, and every Admin string is
a key in `src/features/i18n/admin/` — one fragment per section, every key
prefixed `admin.`, spread into `fr`. An Admin label is a `t()` call like any
other; `test/i18n/admin-language.test.mjs` fails on an English sentence written
into an Admin template. Identifiers stay English: CSV export columns, enum
values, field names, and log lines.

**Terms of sale.** `features/legal/terms.ts` holds ONE predicate: the checkout
checkbox renders and the server refuses exactly when the terms page is
published. The acceptance and the VAT rate ride on the reservation, and
`recordPaidOrder` copies both onto the order. Refusal happens BEFORE the stock
hold.

**Alcohol** (ADR 0039): `features/legal/alcohol.ts` is the same shape, a
build switch (`legal.alcohol`, held to the manifest's `commerce.alcohol`) in
place of a published page. On, the age box (`confirm_age`) is asked on the
cart, Buy now and /checkout and refused before the stock hold, form and JSON
alike, and its moment rides the reservation to `orders.age_confirmed_at`;
`Layout.astro` prints the health message on every storefront page and, under
the theme's footer, the banner of the arrêté du 17 octobre 2016 where a page
passes `alcoholBanner`: the home and the pages that lead to payment. The core
draws the banner in HTML, to the arrêté's graphic rules (`AlcoholBanner.astro`,
`.alcohol-banner` in `base.css`); the shop has no file to provide. Neither is
the theme's to draw, restyle or leave out.

**VAT** (ADR 0010): prices are TTC, so `features/legal/vat.ts` splits tax OUT of
a total. `tax_cents` keeps its own meaning (tax added on top, Stripe Tax); a TTC
store leaves it 0 and reads `vat_amount_cents`. Rates are basis points — 5.5 %
and 2.1 % are ordinary French rates. The rounding is taken once, on the order
total, never per line. A seller in **franchise en base** (ADR 0024) charges no
VAT: `commerce.vatExemption: franchise` in the manifest in place of
`defaultVatRate`, `legal.vatExemption: 'franchise'` in `store.config.ts`, and
`config:validate` refuses the two when they disagree. The order records a rate
and an amount of 0 with `vat_exemption`, which rides the reservation like the
rate, and its page and e-mails print the mention from the ORDER, never from
today's config.

## Invariants — do not break these

1. **Storefront is near-zero client JS.** Server-render everything; progressive
   enhancement only. A little JS is allowed where it earns it (cart drawer,
   /pay polling, Turnstile, a page's photo lightbox, Umami's tracker once the
   shop sets it up) — never required for the page to work.
2. **Orders are paid-only.** The `orders` table holds settled orders. In-flight
   Lightning invoices live in `pending_payments` until settled — never write an
   unpaid order.
3. **Config has two layers.** Operational settings live in the D1 settings table
   and are managed through the admin. Data-coupled defaults live in `config.ts`
   and are overridden by clones in `store.config.ts`. Read effective values
   through the existing settings/config helpers. Currency remains build-time
   and store-wide.
4. **Provider-agnostic core.** `checkout.ts` / `webhook.ts` / shipping never
   import a vendor SDK directly — only the ports. Vendor code stays in adapters.
5. **Admin is fail-closed.** In production, if nothing is configured the admin is
   blocked. Don't add an open admin path. Don't make `/admin` a "secret" path
   (security-through-obscurity) — the auth gate is the protection.
6. **Migrations are additive.** Numbered files in `migrations/`, `CREATE TABLE IF
   NOT EXISTS` / `ALTER TABLE ADD COLUMN`. Never edit an applied migration; never
   `DROP` destructively.
7. **Money is integer minor units** (cents) end to end; format only at the edge
   via `formatPrice()`. Use `toMajorUnits()` / `minorUnitsPerMajor()` for
   currency math (handles JPY/BHD, not just 2-decimal). Never build a
   `Intl.NumberFormat` / `Intl.DateTimeFormat` at a call site — `formatPrice()`,
   `formatDate()` and `features/i18n/format.ts` are the only places that name a
   locale, which is why the admin reads `1 234,56 €` while staying in English.
8. **Tests stay pure.** A `*.test.ts` must NOT import `cloudflare:workers` (vitest
   can't load it). Keep DB/env logic out of unit-tested modules — pass `db` and
   secrets as params (see `lightning/rate.ts`, `auth/session.ts`).
9. **Public routes are plural for browsable collections** — `/products/<slug>`,
   `/categories/<slug>` — matching the admin (`/admin/products`), the JSON API
   (`/api/products/<slug>`), and the feature directories. Token-addressed single
   resources stay singular: `/order/<token>`, `/pay/<publicId>`. Retiring a
   public URL means leaving a 301 stub behind permanently; these paths appear in
   sitemaps, `llms.txt`, and search indexes on stores you don't control.
10. **Media is the only owner of stored files.** Products, pages, and the logo
    record USAGE by `image_key`; removing an image from any of them deletes the
    association only. Only `/api/admin/media/:id` deletes an R2 object with
    its row, and it refuses while anything still references the row. Deletion
    and every association write are guarded in a single SQL statement so the
    two cannot race; never re-introduce a check-then-write.
    A page's zones (ADR 0031) are part of the page: the photos of every zone it
    keeps are claimed with the body's, the model in use or not.
    « Optimiser » in Médias (ticket #255) never writes over an object: the
    lighter file goes under a NEW key, the row and every reference move to it
    in one batch guarded on the row (`features/media/optimize.ts`), and the old
    object goes last. The first key stays in `media.source_key`, which is how
    `shopctl catalog` still recognises the photo.
11. **Page bodies are Markdown with `html: false`.** Raw HTML is escaped, not
    parsed, so a page body can never inject script — including from a
    compromised admin session. The storefront and the admin preview call the
    SAME server-side `renderMarkdown()`; do not add a client-side parser.
    A ```carte block (ADR 0029) is the one block that becomes markup, and only
    `features/maps/render.ts` writes it, from parsed and escaped values —
    never from the block's text. A map's tiles come through the shop's relay,
    which fetches only tiles a published map draws: never point a page at a
    third-party tile server, and never let the relay take a URL.
    An image titled `"gauche"` or `"droite"` stands beside its text (ticket
    #195): the word becomes a class from a closed list
    (`features/pages/mediaSide.ts`) and is never written out.
    A named block — `::: colonnes`, its columns split by `::: colonne`,
    or `::: encadré`, each closed by `:::` (ADR 0030) — becomes markup only
    where the caller passes `blocks` (a page and its preview), and only
    `features/pages/blocks.ts` writes it: names, proportions and classes are
    closed lists.
    A theme's page model (ADR 0031) holds Markdown zones beside the body:
    each is rendered by the same `renderMarkdown()` with the body's options
    (`features/pages/view.ts`), never by its template.
12. **A log line is written, never forwarded.** Structured events with fields
    you chose; an error from a provider goes through `logSafe()`
    (`features/observability/logSafe.ts`), which masks e-mail addresses and
    guest access tokens but is NOT a general PII detector. A provider's error
    body is text it wrote about a customer — Resend's names the recipient — so
    never interpolate one into a message, and never `console.error('…', err)`
    on a path that touches an order, an address or an account. Logs outlive
    the order.
13. **A stored file is what its bytes say it is.** `File.type` comes from
    whoever posted the multipart body. Every upload path validates through
    `validateUpload()`, which reads the header (`features/media/sniff.ts`);
    `validateUploadMetadata()` alone is the cheap pre-check, not the rule.
14. **Some things look wrong on purpose.** Do not "fix" them:
    - the security gate DERIVES the admin routes from `src/pages/admin` and
      `src/pages/api/admin` — never replace that with a list;
    - `slugify()`, `normalizeTags()`, `seoText()`, `parseNetQuantity()` and
      the image-header dimension reader exist twice (the Worker bundle and the build-less CLI),
      pinned against a shared corpus in `test/scripts/catalog.test.mjs`;
    - an RGPD erasure is an ANONYMISATION, never a delete: a paid order is an
      accounting record kept for ten years (`docs/agents/privacy.md`);
    - `provision` KEEPS an existing secret, never rotates it — a new
      `SECRETS_KEK` would break payments with no readable error.

## Recipes — how to add X

- **A product field:** new migration (`ALTER TABLE products ADD COLUMN …`) →
  update `Product`/`AdminProduct` + queries in `features/products/db.ts` → add to
  `ProductForm.astro` + `parseProductForm` in `features/products/form.ts`. If the
  catalogue CSV should carry it too, add a `COLUMNS` entry in
  `shopctl/src/catalog/contract.mjs` and the field to `PRODUCT_FIELDS` in
  `catalog/plan.mjs` — the generated `imports/README.md` and its gate derive from
  that list.
- **A text the merchant edits** (on the home, in the header or footer, on the
  product page): nothing in the core — the theme declares a slot in its own
  `src/themes/<id>/texts.ts` (ADR 0027, `CUSTOMIZING.md`), Admin → Textes du
  thème shows it, and `Catalog.astro`, `Header.astro`, `Footer.astro` or
  `ProductDetail.astro` reads `model.texts[key]` — one record, read by
  middleware in its batch (ticket #225). A wording that belongs to every shop
  is a catalog key instead (`messages.ts`).
- **A line of a product's technical sheet** (allergens, dimensions, grapes):
  nothing in the core — the theme declares it in its own
  `src/themes/<id>/productFields.ts` and draws `model.fields[key]` in
  `ProductDetail.astro` (ADR 0038, `CUSTOMIZING.md`); the product form's
  « Fiche technique » and the catalogue's `field.<key>` column follow.
  `test/storefront/productFields.test.ts` holds every theme to the contract;
  `atelier` carries the witness.
- **A category page or a search page of a theme's own**: nothing in the core —
  the theme adds `src/themes/<id>/CategoryPage.astro` or `SearchPage.astro`,
  drawn from `CategoryPageModel` / `SearchPageModel` (ticket #312,
  `CUSTOMIZING.md`); without one, `features/storefront/templates/` draws the
  page as it always was, and is that theme's design: change it as a design
  change. `test/storefront/listingPages.test.ts` holds every theme's and the
  core's to the contract; `atelier` carries the witness.
- **A row of products on the home** (« Coffrets de Noël »): nothing in the
  core — the theme declares it in its own `src/themes/<id>/selections.ts` and
  draws `model.selections[key]` in `Catalog.astro` (ticket #313,
  `CUSTOMIZING.md`); Admin → Textes du thème lets the merchant fill it with a
  category or a tag. `test/storefront/homeSelections.test.ts` holds every
  theme to the contract; `atelier` carries the witness.
- **A page model** (a page whose layout the theme imposes): nothing in the
  core — the theme declares it in its own `src/themes/<id>/pageModels.ts` and
  draws it in `pages/<key>.astro` (ADR 0031, `CUSTOMIZING.md`); the page
  editor offers it beside « Basique ». `test/storefront/pageModels.test.ts`
  holds every theme's declarations and templates to the contract; the
  `atelier` theme carries the two witnesses.
- **A font of the theme's own:** nothing in the core — the woff2 and its
  `OFL.txt` go in `src/themes/<id>/fonts/`, an `@font-face` with
  `font-display: swap` in the theme's `tokens.css`, and the face the first
  screen needs in its `fonts.ts` (ticket #321, `CUSTOMIZING.md`).
  `theme:check` refuses a font without its licence, past 150 KiB, or loaded
  from another domain (`scripts/theme-fonts.mjs`); `atelier` carries the
  witness.
- **An ornament in a page's title** (`[feuille]`): nothing in the core — the
  theme declares its codes in its own `src/themes/<id>/titles.ts` and draws
  them from the title its template receives (ticket #251, `CUSTOMIZING.md`).
  A place where the core prints a page's title as plain text passes it
  through `plainTitle()` with `activeTitleMarks`; product and category names
  keep their codes.
- **A content page:** nothing to add — merchants create them at `/admin/pages`.
  Published pages appear at `/pages/<slug>`, in the sitemap and `llms.txt`
  automatically. The footer is a menu (migration 0028): a page reaches it only
  through Admin → Navigation, the four legal pages of migration 0040 included.
- **A named block in a page** (a FAQ, a button…): its word joins the
  closed list in `features/pages/blocks.ts`, with its rule, its fixed
  classes in `base.css`, what the preview says about a malformed one, a
  toolbar button in `admin/pages/[id]/edit.astro` and its section of the
  admin guide (ADR 0030). Any other `::: mot` stays text.
- **A page layout preset:** add ONE entry to `PAGE_LAYOUTS` in
  `features/pages/layouts.ts`. The editor dropdown, validation, the storefront,
  and the admin preview all derive from it, and `measure`/`titleAlign` are
  emitted as CSS custom properties, so no stylesheet edit is needed. A preset
  that needs more than those two axes can also target
  `[data-page-layout="<key>"]` in `global.css`. Unknown/removed presets fall
  back to `standard` at render time, so old rows never break.
- **A customer-facing string:** add a key to `src/features/i18n/messages.ts` and
  call `t('…')`. Never a literal in a template — the storefront is French, and a
  literal is the one thing the catalog's type can't catch;
  `test/i18n/storefront-language.test.mjs` fails on one written into a core
  storefront template, a prop default included. Client scripts take
  the string through `define:vars`, never by importing `t` (that would ship the
  whole catalog to the browser).
- **A config setting:** build-time → add to the `SiteConfig` interface AND
  `defaultConfig()` in `config.ts`; read via `getConfig()`; document the override
  in `store.config.example.ts` (per-env overrides can read an env var, see
  `TIME_ZONE`). Runtime (dashboard) → add a `SettingKey` + `StoreSettings` field in
  `features/settings/db.ts` and a form in `/admin/settings`.
- **A payment provider:** implement `PaymentProvider` in a new
  `features/payments/<name>.ts`; add a case to `getPaymentProvider()` in
  `payments/index.ts`; add its key as a `SecretName` in `features/secrets/store.ts`
  (stored encrypted in D1 via the admin vault — provider keys are NOT env vars) and
  a `SecretField` in the settings Payments card.
- **A Lightning backend:** implement `LightningBackend` in
  `features/payments/lightning/<name>.ts`; add a case to `getLightningBackend()`.
- **A shipping zone/rate:** edit `shipping.zones` in `config.ts` default (or
  `store.config.ts`). Pure logic lives in `shipping/calculator.ts` — unit-test it.
  A relay rate names a Boxtal relay offer (`BOXTAL_RELAY_OFFERS`) and is quoted
  only to a caller that passes it in `relayOffers`: a surface that cannot let
  the shopper pick a point never shows one. `/checkout` is that surface; the
  point it lists rides the reservation to the order (`relay_point`). A card
  payment to a zone with a relay rate goes through it too (`zoneOffersRelay`):
  Stripe then gets the chosen rate alone, and the address rides the
  reservation (`ship_address`). A home rate limited to postal codes
  (`postalCodes`, ticket #317) is quoted only to a caller that passes the
  address's `postalCode`, and takes the card through /checkout the same way
  (`zoneHasLocalRates`). A pickup or local rate with a `calendar` (ADR 0042)
  is quoted only to a caller that passes `slots`, which then asks a day and
  slot (`fulfillment_slot`) and hands `reserveInventory` a `HeldSlot`: the
  places are counted in the statement that takes the stock, never kept in a
  counter (`zoneHasCalendars` sends the card through /checkout).
- **A migration:** `npx wrangler d1 migrations create minshop-db <name>` → edit →
  `npm run db:migrate` (local). A deployed environment is migrated by
  `shopctl deploy`, which backs production up first — never migrate it by hand.
- **An admin page:** `src/pages/admin/<x>.astro` using `AdminLayout` (add a nav
  entry there). Mutations go through `/api/admin/*` (covered by the auth gate).
  Its strings are `t('admin.<x>.…')` keys in `src/features/i18n/admin/<x>.ts`
  (a new fragment is added to `admin/index.ts`), never literals. A new
  `Section` of `AdminLayout` takes its chapter of the admin guide,
  `src/features/adminGuide/chapters/<section>.md`, and a place in
  `CORE_CHAPTERS` (ticket #188).
- **A change to an admin screen:** its chapter of the guide follows in the same
  commit. Written for the merchant, in French: tasks, numbered steps, the
  screen's labels in bold. `guide.test.ts` fails on a bold label no admin
  string carries any more, a dead link or a straight apostrophe, and each
  version's notes say what changed in the guide (« ## Guide administrateur »,
  required by `check-release`).
- **A storefront feature behind a flag:** `config.features.<x>` toggle; gate the
  nav link in `Layout.astro` and the route.
- **Customer auth:** `features/auth/customer.ts` is the magic-link adapter (no
  passwords) — reuses `token.ts` (signed HMAC) + the `EmailProvider`. Pages live
  under `pages/account/`. Swap to OAuth by replacing that module. Orders are keyed
  by email, so "my orders" = `listOrdersByEmail` (no per-user join needed).
- **A search backend:** implement `SearchProvider` in `features/search/<name>.ts`;
  add a branch to `getSearchProvider()`. Semantic (`vector`) keeps the index in
  sync via `indexProduct`/`unindexProduct` called from the admin product routes.
- **An integration test for code that reads `env`:** a module importing
  `cloudflare:workers` can't be loaded by a plain Node script. Run the script as
  `node --experimental-strip-types --import ./test/helpers/register-workers-loader.mjs …`
  and call `setWorkersEnv({ DB })` (from `test/helpers/workers-env.mjs`) BEFORE
  the dynamic `import()` of the module under test — the loader resolves
  `cloudflare:workers` to that object, so the code under test is unchanged.
  `applyMigrations(db)` from `test/helpers/d1-schema.mjs` gives the suite the
  real schema, every migration applied, instead of a hand-written subset that
  drifts. `test/integration/settlement.mjs` is the worked example.

## Gotchas — preflight checklist

- **Bare `<` / `<=` in an Astro `{expression}`** parses as a tag open → a
  misleading "Unable to assign attributes when using <> Fragment shorthand"
  error. Fix: flip operands (`0 >= x`), use `!==`, or compute the boolean in
  frontmatter. (`>` is fine; only `<` bites.)
- **Astro drops a line break between two inline pieces.** `{t('a')}` on one
  line and `<strong>…</strong>` on the next render glued: "mot<strong>gras</strong>".
  A sentence with a bold word, a code word or a link is ONE catalog key with
  `**gras**`, `` `code` `` or `[lien]` marks, rendered by
  `<Rich message="…" />` (`features/i18n/Rich.astro`), never fragments
  (ticket #160). `test/i18n/inline-spacing.test.mjs` fails on the pattern.
- **No `main`/`assets` in `wrangler.jsonc`** — the adapter supplies the worker
  entry; setting `main` breaks a clean build.
- **CSRF on POST:** Astro rejects cross-origin form POSTs (403). Browsers send
  `Origin` automatically; `curl` needs `-H "Origin: http://localhost:4321"` +
  `-H "Content-Type: application/x-www-form-urlencoded"`.
- **Admin auth only enforces in production mode.** `astro dev` bypasses the gate
  (so you can't lock yourself out). Test login/middleware with `npm run preview`
  (wrangler dev). On a fresh store the password is set via the `/admin/setup`
  wizard (hashed in D1) — there is no `ADMIN_PASSWORD` env var; until one is set,
  `/admin/setup` is open (bootstrap), then the gate locks.
- **Lightning settlement = re-poll the node.** The webhook is an untrusted nudge;
  authority is `backend.getIncoming()`. Don't trust a webhook to mark paid.
- **Webhooks need `constructEventAsync`** (Stripe) — the sync verifier uses Node
  crypto, absent on Workers. Web Crypto everywhere (see `auth/access.ts`).
- **FTS5 `MATCH` throws on raw input** — sanitize to alphanumeric prefix tokens
  (`features/products/search.ts`).
- **D1 bills the rows a query SCANS, not the rows it returns.** A query on a
  table that grows with the order history (`orders`, `order_items`,
  `order_guest_access`, `checkout_reservations`) needs an index on what it
  filters by, or it reads the whole history on every call — and past five
  million rows a day the Free plan fails every query, every page included,
  until midnight UTC. `test/integration/history-reads.mjs` asserts
  `meta.rows_read` on those paths; a new one belongs there.
- **`wrangler d1 export` fails on FTS5 virtual tables**, which this database has
  since migration 0003. A backup goes through `shopctl backup`
  (`docs/agents/backup.md`), never through a dropped index.
- **Static assets never reach the middleware.** Cloudflare's asset server answers
  `/favicon.svg`, `/placeholder.*` and `/_astro/*` before the Worker runs, so a
  header added in `src/middleware.ts` does not apply to them. `public/_headers`
  and `src/features/http/securityHeaders.ts` are one list in two places;
  `test/scripts/security-headers.test.mjs` keeps the two in step.
- **The `mcp/` Worker has its OWN `package.json` + `node_modules`.** Never add
  `agents` / `@modelcontextprotocol/sdk` to the ROOT package.json — the Agents SDK
  pulls in workerd/miniflare deps that silently break the storefront's Astro build
  ("require_dist is not a function" in the CF Vite plugin). Install MCP deps in
  `mcp/` only. Build it independently with `npm run mcp:check` (`npm run verify`
  also includes it).

## Conventions

- Comments explain *why*, match surrounding density.
- Colocate tests: `foo.ts` + `foo.test.ts` — except under `src/pages/`, where
  Astro builds every file into a public route, a test included: a route's
  logic and its test go in `src/features/`
  (`test/scripts/page-routes.test.mjs`). Test pure logic; integration (D1/R2)
  lives in `test/integration/`, against real migrations and the built Worker.
- A unit test's temporary directory comes from `scratchDir(prefix)`
  (`test/helpers/scratch.mjs`), which removes it when the test ends. Under
  vitest, TMPDIR is a root that `test/helpers/temp-root.mjs` removes at the
  end of the run, and the line it prints counts what the suites left: before
  ticket #184 a run left 1.5 to 4 GB in /tmp.
- The name merchants and their customers see is **SolistaShop**: a screen, an
  e-mail, an invoice or a shop's GitHub page says SolistaShop, never minshop.
  minshop stays the technical name — repositories, `shopctl`, packages,
  resource names, environment variables, storage keys, ADRs — and the
  upstream's in the MIT notice. `test/i18n/product-name.test.mjs` holds the
  catalog and the admin guide to it.
- Don't install npm packages without asking. Don't run deploy/publish commands
  unless explicitly told.
- After non-trivial UI changes, screenshot to verify, or run
  `npm run test:browser`. Screenshots stay outside the repository and are
  deleted after.
