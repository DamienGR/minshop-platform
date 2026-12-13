-- Migration 0077: variants on two axes, size and colour (ADR 0041; ticket #314).
--
-- A product may name up to two axes (« Taille », « Couleur »): one row per
-- axis in `product_options`, at position 1 or 2. Each variant carries its
-- value on each axis (`option1`, `option2`), and remains what it was: a
-- combination with its own price, stock, SKU and photo. Its `label` stays
-- stored, composed of its values in the axes' order (« M · Bleu »), so the
-- cart, the reservation, the order, Stripe and the e-mails read a variant and
-- a label exactly as before.
--
-- Without loss: `products.variant_label` becomes the first axis and each
-- label its value, so a product with one axis renders and sells as it did.
-- `variant_label` and `label` keep being written by the core: a core older
-- than this one, rolled back to, reads them and nothing else (ADR 0001).
-- A variant whose `option1` is NULL (written by such a core) reads its label
-- as its first value.

CREATE TABLE IF NOT EXISTS product_options (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  position    INTEGER NOT NULL CHECK (position IN (1, 2)),
  name        TEXT    NOT NULL,
  UNIQUE (product_id, position)
);

ALTER TABLE product_variants ADD COLUMN option1 TEXT;
ALTER TABLE product_variants ADD COLUMN option2 TEXT;

INSERT OR IGNORE INTO product_options (product_id, position, name)
  SELECT id, 1, TRIM(variant_label) FROM products
   WHERE variant_label IS NOT NULL AND TRIM(variant_label) <> '';

UPDATE product_variants SET option1 = label WHERE option1 IS NULL;

-- An axis renamed, added or removed changes the product page (migration 0067).
CREATE TRIGGER IF NOT EXISTS product_options_lastmod_insert
AFTER INSERT ON product_options
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.product_id;
END;

CREATE TRIGGER IF NOT EXISTS product_options_lastmod_update
AFTER UPDATE OF name ON product_options
WHEN OLD.name IS NOT NEW.name
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.product_id;
END;

CREATE TRIGGER IF NOT EXISTS product_options_lastmod_delete
AFTER DELETE ON product_options
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = OLD.product_id;
END;
