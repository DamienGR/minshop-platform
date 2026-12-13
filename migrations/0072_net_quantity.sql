-- Migration 0072: a product's net quantity, and through it its price per kilo
-- or per litre (ticket #310).
--
-- A prepacked product shows its price per unit of measure wherever it is sold:
-- a 190 g jar at 8,50 € also says « 44,74 €/kg ». The merchant gives the net
-- quantity, a number and a unit of a closed list (g, kg, ml, cl, l), on the
-- product and, when they differ, on each variant; the storefront computes the
-- unit price (features/products/netQuantity.ts) and never stores it.
--
-- Not `weight_grams` (migration 0030): that one is the packed weight, which
-- prices shipping. A variant's NULL pair inherits its product's, as a pair.
-- NULL, as every existing row gets, is no net quantity: the page renders as
-- it did.
ALTER TABLE products ADD COLUMN net_quantity REAL;
ALTER TABLE products ADD COLUMN net_unit TEXT;
ALTER TABLE product_variants ADD COLUMN net_quantity REAL;
ALTER TABLE product_variants ADD COLUMN net_unit TEXT;

-- Both are part of what a product's page shows: its date moves for the
-- sitemap (migration 0067), by triggers of their own, so 0067's stay as
-- applied (ADR 0006).
CREATE TRIGGER IF NOT EXISTS products_lastmod_net_quantity
AFTER UPDATE OF net_quantity, net_unit ON products
WHEN OLD.net_quantity IS NOT NEW.net_quantity OR OLD.net_unit IS NOT NEW.net_unit
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
END;

CREATE TRIGGER IF NOT EXISTS product_variants_lastmod_net_quantity
AFTER UPDATE OF net_quantity, net_unit ON product_variants
WHEN OLD.net_quantity IS NOT NEW.net_quantity OR OLD.net_unit IS NOT NEW.net_unit
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.product_id;
END;
