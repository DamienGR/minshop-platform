-- Migration 0067: when a product or a category last changed what its page
-- shows, for the sitemap's <lastmod> (ticket #277).
--
-- A date that moves without a reason teaches Google to ignore the field, so
-- the date moves only for a change a visitor could see: a text, a price, a
-- photo, a variant, a category, and stock only when the page goes from « en
-- stock » to « épuisé » or back. Never at a deploy, never at a request.
--
-- Existing rows keep NULL: no <lastmod> until their next change, rather than
-- the date of this migration, which would claim a change that did not happen.
--
-- Who writes it:
--
-- - The triggers below, for every UPDATE and DELETE: the admin, the catalogue
--   import, a sale, a refund and an expired hold all go through them, and an
--   UPDATE that rewrites a column with its own value moves nothing (each WHEN
--   compares the old row with the new). `updated_at` itself is in no column
--   list, so a trigger's own write never fires another.
-- - The code that INSERTS, for a new row and for the product or category a
--   new child row belongs to (createProduct, createCategory, the variant,
--   extra, field, photo and category-link writes, `shopctl catalog`). Not an
--   INSERT trigger: `shopctl restore` puts every row back by INSERT, parents
--   first, and proves itself by comparing each table with the archive. An
--   INSERT trigger would stamp the restored rows with the restore's date, and
--   the proof would fail on `products`.
--
-- The timestamps are `datetime('now')`, UTC, like `pages.updated_at`; the
-- sitemap writes them in the W3C format.
ALTER TABLE products ADD COLUMN updated_at TEXT;
ALTER TABLE categories ADD COLUMN updated_at TEXT;

-- The search index (migration 0003) follows only the columns it holds. Its
-- update trigger fired on EVERY update of a product, and the triggers below
-- update the product again from inside the update that changed it, before the
-- index has seen the first change: the nested firing told the index to delete
-- the NEW name and description, which it did not hold yet, and an
-- external-content FTS5 index told to delete what it does not hold is
-- corrupt (« database disk image is malformed »). Scoped to its two columns,
-- it no longer fires for the date, and fires once, in order, for the rest.
DROP TRIGGER IF EXISTS products_fts_au;
CREATE TRIGGER products_fts_au AFTER UPDATE OF name, description ON products BEGIN
  INSERT INTO products_fts(products_fts, rowid, name, description)
    VALUES ('delete', old.id, old.name, old.description);
  INSERT INTO products_fts(rowid, name, description)
    VALUES (new.id, new.name, new.description);
END;

-- What a product's page shows of its own row. Not `related_ids` (computed in
-- the background), not `stock` (the next trigger), not the deliverable's name.
CREATE TRIGGER IF NOT EXISTS products_lastmod_update
AFTER UPDATE OF name, slug, sku, description, price_cents, image_key, active, variant_label,
  weight_grams, requires_shipping, file_key, tags, seo_title, seo_description ON products
WHEN OLD.name IS NOT NEW.name OR OLD.slug IS NOT NEW.slug OR OLD.sku IS NOT NEW.sku
  OR OLD.description IS NOT NEW.description OR OLD.price_cents IS NOT NEW.price_cents
  OR OLD.image_key IS NOT NEW.image_key OR OLD.active IS NOT NEW.active
  OR OLD.variant_label IS NOT NEW.variant_label OR OLD.weight_grams IS NOT NEW.weight_grams
  OR OLD.requires_shipping IS NOT NEW.requires_shipping OR OLD.file_key IS NOT NEW.file_key
  OR OLD.tags IS NOT NEW.tags OR OLD.seo_title IS NOT NEW.seo_title
  OR OLD.seo_description IS NOT NEW.seo_description
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
END;

-- In stock or sold out: the only stock change a page shows.
CREATE TRIGGER IF NOT EXISTS products_lastmod_stock
AFTER UPDATE OF stock ON products
WHEN (OLD.stock > 0) IS NOT (NEW.stock > 0)
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS product_variants_lastmod_update
AFTER UPDATE OF label, price_cents, sku, position, active, image_id, weight_grams ON product_variants
WHEN OLD.label IS NOT NEW.label OR OLD.price_cents IS NOT NEW.price_cents OR OLD.sku IS NOT NEW.sku
  OR OLD.position IS NOT NEW.position OR OLD.active IS NOT NEW.active
  OR OLD.image_id IS NOT NEW.image_id OR OLD.weight_grams IS NOT NEW.weight_grams
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.product_id;
END;

CREATE TRIGGER IF NOT EXISTS product_variants_lastmod_stock
AFTER UPDATE OF stock ON product_variants
WHEN (OLD.stock > 0) IS NOT (NEW.stock > 0)
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.product_id;
END;

CREATE TRIGGER IF NOT EXISTS product_variants_lastmod_delete
AFTER DELETE ON product_variants
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = OLD.product_id;
END;

CREATE TRIGGER IF NOT EXISTS product_images_lastmod_update
AFTER UPDATE OF image_key, position, alt ON product_images
WHEN OLD.image_key IS NOT NEW.image_key OR OLD.position IS NOT NEW.position OR OLD.alt IS NOT NEW.alt
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.product_id;
END;

CREATE TRIGGER IF NOT EXISTS product_images_lastmod_delete
AFTER DELETE ON product_images
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = OLD.product_id;
END;

CREATE TRIGGER IF NOT EXISTS product_extras_lastmod_update
AFTER UPDATE OF label, price_delta_cents, position, active ON product_extras
WHEN OLD.label IS NOT NEW.label OR OLD.price_delta_cents IS NOT NEW.price_delta_cents
  OR OLD.position IS NOT NEW.position OR OLD.active IS NOT NEW.active
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.product_id;
END;

CREATE TRIGGER IF NOT EXISTS product_extras_lastmod_delete
AFTER DELETE ON product_extras
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = OLD.product_id;
END;

CREATE TRIGGER IF NOT EXISTS product_custom_fields_lastmod_update
AFTER UPDATE OF label, help_text, max_length, required, position, extra_id ON product_custom_fields
WHEN OLD.label IS NOT NEW.label OR OLD.help_text IS NOT NEW.help_text
  OR OLD.max_length IS NOT NEW.max_length OR OLD.required IS NOT NEW.required
  OR OLD.position IS NOT NEW.position OR OLD.extra_id IS NOT NEW.extra_id
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.product_id;
END;

CREATE TRIGGER IF NOT EXISTS product_custom_fields_lastmod_delete
AFTER DELETE ON product_custom_fields
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = OLD.product_id;
END;

-- A product leaving a category changes both pages: the product's links and
-- trail, the category's grid.
CREATE TRIGGER IF NOT EXISTS product_categories_lastmod_delete
AFTER DELETE ON product_categories
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = OLD.product_id;
  UPDATE categories SET updated_at = datetime('now') WHERE id = OLD.category_id;
END;

-- The merchant's order of a category's products (migration 0060).
CREATE TRIGGER IF NOT EXISTS category_product_positions_lastmod_update
AFTER UPDATE OF position ON category_product_positions
WHEN OLD.position IS NOT NEW.position
BEGIN
  UPDATE categories SET updated_at = datetime('now') WHERE id = NEW.category_id;
END;

CREATE TRIGGER IF NOT EXISTS category_product_positions_lastmod_delete
AFTER DELETE ON category_product_positions
BEGIN
  UPDATE categories SET updated_at = datetime('now') WHERE id = OLD.category_id;
END;

-- What a category's page shows of its own row. Not `position`, its rank
-- among its siblings, which is its parent's page.
CREATE TRIGGER IF NOT EXISTS categories_lastmod_update
AFTER UPDATE OF name, slug, parent_id, image_key, description, seo_title, seo_description, hidden,
  page_text ON categories
WHEN OLD.name IS NOT NEW.name OR OLD.slug IS NOT NEW.slug OR OLD.parent_id IS NOT NEW.parent_id
  OR OLD.image_key IS NOT NEW.image_key OR OLD.description IS NOT NEW.description
  OR OLD.seo_title IS NOT NEW.seo_title OR OLD.seo_description IS NOT NEW.seo_description
  OR OLD.hidden IS NOT NEW.hidden OR OLD.page_text IS NOT NEW.page_text
BEGIN
  UPDATE categories SET updated_at = datetime('now') WHERE id = NEW.id;
END;
