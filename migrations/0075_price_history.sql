-- Migration 0075: a reduction the merchant declares, and the history of prices
-- its reference is read from (ticket #316).
--
-- A price announced as reduced must be compared with the lowest price practised
-- in the 30 days before the reduction (code de la consommation, L112-1-1). The
-- merchant declares the reduction, never the reference: the shop reads it from
-- what it charged, so an announcement that breaks the rule cannot be written
-- (features/products/sale.ts).
--
-- The reduction is a percentage off every price of the product, its own and
-- its variants', from a first day to an optional last day, both in the shop's
-- calendar as a discount code's are (migration 0069). The price in force is
-- read at each request: the reduction starts and ends with its dates, without
-- a deploy or a scheduled task. NULL, as every existing row gets, is no
-- reduction: the shop sells as it did.
ALTER TABLE products ADD COLUMN sale_percent INTEGER;
ALTER TABLE products ADD COLUMN sale_starts_on TEXT;
ALTER TABLE products ADD COLUMN sale_ends_on TEXT;

-- Each regular price from the moment it was set: the product's own (variant_id
-- NULL) and each variant's. A CHANGE is written by the triggers below, so every
-- writer is covered, the admin, the mobile screen, `shopctl catalog`, in the
-- statement that changes the price. A product or a variant CREATED writes its
-- first row itself (createProduct, createVariant, the catalogue's plan), as it
-- stamps its own date (migration 0067): `shopctl restore` puts rows back by
-- INSERT, and a trigger there would add a row the archive does not hold. One
-- writer that forgot would only lose the struck price, never invent one: an
-- item without a row before a reduction announces nothing.
CREATE TABLE IF NOT EXISTS price_history (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  INTEGER NOT NULL,
  variant_id  INTEGER,
  price_cents INTEGER NOT NULL,
  since       TEXT    NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_price_history_product ON price_history (product_id, since);

-- Each reduction once it has been practised, whatever replaced it: a later
-- reduction's reference must count the prices of an earlier one. A row is
-- written when the product's reduction changes after its first day, from its
-- first day to its last, or to tomorrow when it was cut short. Tomorrow, not
-- today: the trigger knows the UTC date, not the shop's, and a period counted
-- one day too long can only lower a reference, never inflate a reduction.
CREATE TABLE IF NOT EXISTS sale_history (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL,
  percent    INTEGER NOT NULL,
  starts_on  TEXT    NOT NULL,
  ends_on    TEXT    NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sale_history_product ON sale_history (product_id, starts_on);

-- The prices in force today start the history: what came before is not known,
-- so for its first 30 days a reduction is compared with today's price.
INSERT INTO price_history (product_id, variant_id, price_cents)
  SELECT id, NULL, price_cents FROM products;
INSERT INTO price_history (product_id, variant_id, price_cents)
  SELECT product_id, id, price_cents FROM product_variants;

CREATE TRIGGER IF NOT EXISTS products_price_history_update
AFTER UPDATE OF price_cents ON products
WHEN OLD.price_cents IS NOT NEW.price_cents
BEGIN
  INSERT INTO price_history (product_id, variant_id, price_cents) VALUES (NEW.id, NULL, NEW.price_cents);
END;

CREATE TRIGGER IF NOT EXISTS product_variants_price_history_update
AFTER UPDATE OF price_cents ON product_variants
WHEN OLD.price_cents IS NOT NEW.price_cents
BEGIN
  INSERT INTO price_history (product_id, variant_id, price_cents) VALUES (NEW.product_id, NEW.id, NEW.price_cents);
END;

CREATE TRIGGER IF NOT EXISTS products_sale_history
AFTER UPDATE OF sale_percent, sale_starts_on, sale_ends_on ON products
WHEN OLD.sale_percent IS NOT NULL
 AND OLD.sale_starts_on <= date('now', '+1 day')
 AND (OLD.sale_percent IS NOT NEW.sale_percent
      OR OLD.sale_starts_on IS NOT NEW.sale_starts_on
      OR OLD.sale_ends_on IS NOT NEW.sale_ends_on)
BEGIN
  INSERT INTO sale_history (product_id, percent, starts_on, ends_on)
  VALUES (
    OLD.id,
    OLD.sale_percent,
    OLD.sale_starts_on,
    CASE
      WHEN OLD.sale_ends_on IS NOT NULL AND OLD.sale_ends_on < date('now', '+1 day') THEN OLD.sale_ends_on
      ELSE date('now', '+1 day')
    END
  );
END;

-- A product's history goes with it. Ids are AUTOINCREMENT and never reused,
-- but nothing should outlive what it describes.
CREATE TRIGGER IF NOT EXISTS products_price_history_delete
AFTER DELETE ON products
BEGIN
  DELETE FROM price_history WHERE product_id = OLD.id;
  DELETE FROM sale_history WHERE product_id = OLD.id;
END;

CREATE TRIGGER IF NOT EXISTS product_variants_price_history_delete
AFTER DELETE ON product_variants
BEGIN
  DELETE FROM price_history WHERE variant_id = OLD.id;
END;

-- What a product's page shows moves its date for the sitemap (migration
-- 0067), as its net quantity does (0072).
CREATE TRIGGER IF NOT EXISTS products_lastmod_sale
AFTER UPDATE OF sale_percent, sale_starts_on, sale_ends_on ON products
WHEN OLD.sale_percent IS NOT NEW.sale_percent
  OR OLD.sale_starts_on IS NOT NEW.sale_starts_on
  OR OLD.sale_ends_on IS NOT NEW.sale_ends_on
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
END;
