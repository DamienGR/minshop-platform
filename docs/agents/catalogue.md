# The catalogue import

Detail page of [AGENTS.md](../../AGENTS.md), which holds the loop, the
invariants and the rules that apply everywhere. Read this before working on `shopctl catalog`.

`shopctl catalog` turns a merchant's CSV into the store's rows. `shopctl/src/catalog/`
is the pipeline, and the split is the point: **csv → contract → media → plan**
are pure, **store** is the only file that reaches wrangler. That is what lets
`--dry-run` be the same code path as the real import rather than a second
implementation of it, and what lets `npm run test:catalog` apply the REAL
statements to the REAL migrations through `node:sqlite`
(`test/helpers/catalog-sqlite.mjs`, a child process because that module wants
`--experimental-sqlite` on the lower half of the Node line).

Four properties hold, and each one is a test:

- **identity is the SKU.** `products.sku` (migration 0042, partial UNIQUE index)
  for a product, `product_variants.sku` for a variant. A variant product's rows
  share a parent reference in the `product` column; that reference is the
  product row's own SKU.
  A variant is a combination on one or two axes (ADR 0041): `option1_name`
  and `option1`, plus `option2_name` and `option2` for the second; its label
  is composed (`M · Bleu`), and the axes go to `product_options`. A file
  written for one axis says `variant_group` and `variant`, read as aliases
  (`COLUMN_ALIASES`); both spellings in one file are refused. The limits
  (60 characters a value, 120 variants a product) and the label are twins
  of `src/features/products/options.ts`, pinned in the catalogue test.
- **idempotent and resumable without bookkeeping.** Re-running a file produces a
  plan with NOTHING in it. There is no journal: an interrupted run leaves state
  the next run reads, and the plan computed from it is exactly the remainder.
  Image keys are `media/<20 hex of sha256>.<ext>` — content-addressed, so a
  shared photo is one object and a re-run uploads nothing. (The admin's own
  uploads stay randomly keyed; see `mediaKeyFor()` for the 20-character budget.)
  A photo « Optimiser » made lighter in Médias (ticket #255) lives under a new
  key and keeps this one in `media.source_key` (migration 0063): the plan
  resolves a file's key through it, so a re-run still sends nothing and a
  rebuilt gallery names the lighter file.
- **nothing is written until everything is judged**, and **nothing is deleted**.
  A variant leaving the catalogue is deactivated (`order_items.variant_id`
  points at it); products absent from the file are untouched. Losses ask:
  `--allow-slug-change`, `--allow-remove-variants`, `--create-categories`.
- **the SQL file is the security surface.** One `wrangler d1 execute --file` per
  import means inlined values, so `catalog/sql.mjs` does the quoting and the
  gate writes `'); DROP TABLE products;--` into a store and reads it back.

An optional column says nothing when it is ABSENT, which is not the same as
empty. `tags` (ticket #159, ADR 0026), `seo_title` and `seo_description`
(ticket #216) are the ones where the difference is a write: a file without the
column leaves the store's value as the admin set it (the plan neither compares
nor writes it), a file with the column is the truth, and an empty cell clears
it. A `seo_description` past 160 characters is refused, as the admin refuses
it; `seo_title` has no limit. Both fold to one line the way the admin does,
keeping the no-break spaces (U+00A0, U+2007, U+202F) a French file types
before `:` and inside « » (ticket #218).

The technical sheet (ticket #309, ADR 0038) has one column per field the
shop's theme declares, `field.<key>`, product-scoped, with the same
absent-or-empty rule key by key: the plan merges the file's columns over the
row's `fields` object, so a key the file has no column for, or the theme no
longer declares, stays. The keys are the theme's, so they are not in `COLUMNS`:
`catalog/themeFields.mjs` imports the active theme's `productFields.ts` and
`src/features/productFields/fields.ts` in a child Node with type stripping
(the precedent is `shopctl admin`'s hash) and judges every cell with the
admin's own rule — length, no image in Markdown — rather than a copy of it.
Only a file with a `field.` column spawns it. The stored spelling (keys
sorted, empties dropped) exists twice like the rules below, `readFields()` /
`serializeFields()` in `plan.mjs`, pinned against the store's.

The net quantity (ticket #310) is two unit-scoped columns, `net_quantity` and
`net_unit` (g, kg, ml, cl, l), read as a pair with the same absent-or-empty
rule: absent, the store's pair stays, on the product and on its variants;
present and empty, it is cleared. `net_unit` without `net_quantity` is
refused, since it would clear every quantity. With variants each row carries
its own pair and the product's is cleared, as its weight is. The rule
(`parseNetQuantity()`) exists twice, `contract.mjs` and
`src/features/products/netQuantity.ts`, pinned by a shared corpus; the
quantity is inlined by `realOrNull()` in `sql.mjs`. The price per kilo is
never imported: the storefront computes it.

A category `--create-categories` makes is top-level, and takes its place by the
admin's rule (ticket #228, `src/features/categories/order.ts`): last when the
merchant has ranged the top level, at its alphabetical place (position 0) when
not. The rule is one subquery in the INSERT, written twice like the four below
(`nextPositionSql()` in `src/features/categories/db.ts`), and pinned against the
real migrations in `test/scripts/catalog.test.mjs`.

An import links products to categories and writes no product order (ticket
#239, migration 0060): a product it adds to a category the merchant ordered in
Admin → Catégories → « Ordre des produits » follows the placed ones on that
page, newest first, until the merchant places it. A link it removes leaves the
product's row in `category_product_positions`, which the page no longer reads
and the next save drops.

Four pure rules exist twice on purpose — `slugify()`, `normalizeTags()`,
`seoText()` and the image-header dimension reader — because one copy lives in
the Worker bundle and the other in a CLI with no build step. Each pair is pinned against a shared
corpus in `test/scripts/catalog.test.mjs`; keep them that way rather than
"fixing" the duplication.
