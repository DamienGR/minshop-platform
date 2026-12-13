-- Migration 0071: a product's technical sheet (ticket #309, ADR 0038).
--
-- The fields are the THEME's: allergens and storage for a delicatessen,
-- grapes and vintage for a wine, dimensions and materials for a bag. A theme
-- declares them in its optional `productFields.ts`; the merchant fills them in
-- on each product (Admin → Produits, « Fiche technique ») or through the
-- catalogue's `field.<key>` columns; the product page receives them.
--
-- One JSON object per product, keys sorted, empty values left out
-- (features/productFields/fields.ts). NULL, as every existing row gets, is an
-- empty sheet. A key the theme no longer declares is kept, not shown, the way
-- a page keeps the zones of a model it left (ADR 0031).
ALTER TABLE products ADD COLUMN fields TEXT;

-- A sheet is part of what a product's page shows: its date moves for the
-- sitemap (migration 0067). Its own trigger, so the one of 0067 stays as
-- applied (ADR 0006).
CREATE TRIGGER IF NOT EXISTS products_lastmod_fields
AFTER UPDATE OF fields ON products
WHEN OLD.fields IS NOT NEW.fields
BEGIN
  UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
END;
