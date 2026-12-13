-- Migration 0074: the home's selections (ticket #313).
--
-- A theme declares its rows in its own `selections.ts` (key, label, how many
-- products); this table holds what the merchant chose for each: a category or
-- a tag, never both, the order (the category's own, or the newest first), and
-- a title. No row = an empty row, which the theme does not draw. Keys the
-- active theme no longer declares are kept and ignored, as `theme_texts` does.
--
-- `category_id` carries no foreign key: `deleteCategory()` removes the rows
-- that name the category in its own batch, and a restore copies tables in any
-- order. A row whose category is hidden stays, and lists nothing until the
-- category is shown again.
CREATE TABLE IF NOT EXISTS home_selections (
  key         TEXT PRIMARY KEY,
  tag         TEXT,
  category_id INTEGER,
  sort        TEXT NOT NULL DEFAULT 'newest' CHECK (sort IN ('newest', 'category')),
  title       TEXT,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((tag IS NULL) <> (category_id IS NULL))
);
