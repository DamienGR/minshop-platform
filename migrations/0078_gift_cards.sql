-- Migration 0078: gift cards with a balance, sold by the shop (plan §13.61,
-- ADR 0040, ticket #318).
--
-- A product marked `gift_card` sells a card: it ships nothing and carries no
-- VAT at the sale (a multi-purpose voucher; the VAT is due on the articles the
-- card pays for). Each unit of a paid card line becomes a row of `gift_cards`,
-- its code generated like an ADR 0033 gift code (60 bits, Crockford's
-- capitals), and is sent to the buyer with the order.
--
-- A card's balance is never a counter: it is the sum of `gift_card_ledger`
-- (issue +, spend -, recredit +), less what the reservations still waiting
-- for their payment hold. The reservation insert judges the balance in the
-- statement that takes the stock (features/orders/reservations.ts), so two
-- checkouts cannot spend the same euros; an abandoned one gives them back
-- with its stock, and the settled order writes its spend to the ledger. No
-- trigger on INSERT: `shopctl restore` puts the rows back as they were.
CREATE TABLE IF NOT EXISTS gift_cards (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  public_id     TEXT    NOT NULL UNIQUE,             -- gft_
  code          TEXT    NOT NULL UNIQUE,             -- "7KQ2-…", capitals
  order_id      INTEGER REFERENCES orders(id),       -- the order that sold it
  initial_cents INTEGER NOT NULL,                    -- minor units
  currency      TEXT    NOT NULL,
  ends_on       TEXT,                                -- 'YYYY-MM-DD' included, or NULL
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS gift_card_ledger (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  gift_card_id  INTEGER NOT NULL REFERENCES gift_cards(id),
  kind          TEXT    NOT NULL,                    -- 'issue' | 'spend' | 'recredit'
  amount_cents  INTEGER NOT NULL,                    -- signed: a spend is negative
  order_id      INTEGER REFERENCES orders(id),
  created_at    TEXT    NOT NULL DEFAULT (datetime('now')),
  -- One movement of a kind per card and order: a settlement replayed, or a
  -- recredit clicked twice, writes nothing more.
  UNIQUE (gift_card_id, kind, order_id)
);

CREATE INDEX IF NOT EXISTS idx_gift_cards_order ON gift_cards(order_id);

-- The product that sells a card, and the order line that sold one.
ALTER TABLE products ADD COLUMN gift_card INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN gift_card INTEGER NOT NULL DEFAULT 0;

-- Carried from the checkout to the order like a discount code: the card that
-- pays, and what it pays. The reservation holds the amount until the order
-- writes it to the ledger.
ALTER TABLE checkout_reservations ADD COLUMN gift_card_id INTEGER;     -- → gift_cards.id
ALTER TABLE checkout_reservations ADD COLUMN gift_card_cents INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN gift_card_id INTEGER;                    -- → gift_cards.id
ALTER TABLE orders ADD COLUMN gift_card_cents INTEGER NOT NULL DEFAULT 0;

-- A card's balance reads these, never the whole history.
CREATE INDEX IF NOT EXISTS idx_checkout_reservations_gift_card
  ON checkout_reservations(gift_card_id, status) WHERE gift_card_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_gift_card
  ON orders(gift_card_id) WHERE gift_card_id IS NOT NULL;
