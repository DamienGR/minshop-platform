-- Migration 0068: the numbered invoice (plan §13.38, ADR 0036).
--
-- `invoices` holds every invoice and credit note the shop has issued, in the
-- order of their numbers. A row is a DOCUMENT, not a view of the order:
-- `document` is the JSON of everything it says (the seller and the buyer as
-- they were, the lines, the totals, the VAT, the mentions), and nothing is
-- read anywhere else to render it. `digest` is the SHA-256 of that text, in
-- hexadecimal.
--
-- A number is `series` and `seq`: one series per kind and per year of issue
-- (`F-2027`, `AV-2027`; `TEST-F-2027` outside production), `seq` from 1, and
-- `number` the two written out (`F-2027-000001`). The issuing statement takes
-- the series' highest `seq` plus one, in the same D1 batch as the paid order
-- (features/invoices/issue.ts): two settlements cannot share a number nor skip
-- one, and UNIQUE (series, seq) refuses the statement that would.
--
-- `issue_date` is the day of issue in the shop's time zone, as the document
-- prints it: what a period of the journal is cut on.
--
-- A credit note (`credit_note`) points at the refund it answers (`refund_id`,
-- unique: a refund replayed does not make two) and at the invoice it corrects
-- (`corrects_id`). Amounts are positive for both kinds; the kind says which
-- way they go.
CREATE TABLE IF NOT EXISTS invoices (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  kind           TEXT    NOT NULL CHECK (kind IN ('invoice', 'credit_note')),
  series         TEXT    NOT NULL,                     -- 'F-2027'
  seq            INTEGER NOT NULL,                     -- 1, 2, 3…
  number         TEXT    NOT NULL UNIQUE,              -- 'F-2027-000001'
  order_id       INTEGER NOT NULL REFERENCES orders(id),
  refund_id      INTEGER UNIQUE REFERENCES refunds(id),
  corrects_id    INTEGER REFERENCES invoices(id),
  issued_at      TEXT    NOT NULL,                     -- ISO 8601, UTC
  issue_date     TEXT    NOT NULL,                     -- 'YYYY-MM-DD', the shop's time zone
  currency       TEXT    NOT NULL,
  total_cents    INTEGER NOT NULL,                     -- TTC
  net_cents      INTEGER NOT NULL,                     -- HT
  vat_cents      INTEGER NOT NULL,
  vat_rate_bps   INTEGER,
  vat_exemption  TEXT,                                 -- 'franchise' or NULL
  specimen       INTEGER NOT NULL DEFAULT 0,           -- 1 outside production
  document       TEXT    NOT NULL,                     -- JSON (features/invoices/document.ts)
  digest         TEXT    NOT NULL,                     -- SHA-256 of `document`, hex
  archived_at    TEXT,                                 -- when FILES/invoices/ received its copy
  created_at     TEXT    NOT NULL DEFAULT (datetime('now')),
  UNIQUE (series, seq)
);

-- An order's invoices, on its page; the period of the list and the journal;
-- the copies still to write.
CREATE INDEX IF NOT EXISTS idx_invoices_order ON invoices(order_id);
CREATE INDEX IF NOT EXISTS idx_invoices_issue_date ON invoices(issue_date, id);
CREATE INDEX IF NOT EXISTS idx_invoices_unarchived ON invoices(id) WHERE archived_at IS NULL;

-- An issued invoice is never changed and never deleted: it is corrected by a
-- credit note that cites it. The one write a row takes after its insert is
-- `archived_at`, once, from empty to a date. A column added to this table by
-- a later migration joins the first list.
--
-- `shopctl restore` writes into an EMPTY table, which a DELETE of no row
-- leaves alone; it refuses a target that already holds invoices.
CREATE TRIGGER IF NOT EXISTS invoices_immutable
  BEFORE UPDATE OF id, kind, series, seq, number, order_id, refund_id, corrects_id, issued_at, issue_date,
    currency, total_cents, net_cents, vat_cents, vat_rate_bps, vat_exemption, specimen, document, digest, created_at
  ON invoices
BEGIN
  SELECT RAISE(ABORT, 'an issued invoice cannot be changed');
END;

CREATE TRIGGER IF NOT EXISTS invoices_archived_once
  BEFORE UPDATE OF archived_at ON invoices
  WHEN old.archived_at IS NOT NULL OR new.archived_at IS NULL
BEGIN
  SELECT RAISE(ABORT, 'an issued invoice cannot be changed');
END;

CREATE TRIGGER IF NOT EXISTS invoices_never_deleted
  BEFORE DELETE ON invoices
BEGIN
  SELECT RAISE(ABORT, 'an issued invoice cannot be deleted');
END;

-- The rank a series continues from when its rows do not say it (ADR 0036): a
-- database restored from a backup older than its last invoices must not give
-- the next order a number a buyer already holds. Written only by a restore,
-- from what the database held before it was replaced; read by every
-- allocation, which takes the higher of the series' last rank and this one.
CREATE TABLE IF NOT EXISTS invoice_floors (
  series TEXT PRIMARY KEY,
  seq INTEGER NOT NULL CHECK (seq >= 0)
);

-- The buyer's billing address, when it is not the one the parcel goes to: a
-- JSON address like `ship_address`. Given by Stripe's page, or carried by
-- the reservation (forgotten with its delivery address); the order keeps it,
-- the invoice copies it. Absent, the invoice takes the delivery address.
ALTER TABLE checkout_reservations ADD COLUMN bill_address TEXT;
ALTER TABLE orders ADD COLUMN bill_address TEXT;
