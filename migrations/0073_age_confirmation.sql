-- Migration 0073: the buyer certified being of age (ticket #311, ADR 0039).
--
-- A shop that sells alcohol asks « Je certifie avoir 18 ans révolus » on the
-- forms that lead to payment, and refuses the order without it (code de la
-- santé publique, art. L3342-1). The moment rides on the reservation, given at
-- checkout, and is copied onto the order by the settlement that writes it, as
-- the terms acceptance is (migration 0039).
--
-- ISO-8601 UTC to the second, the shape datetime() writes. NULL, as every
-- existing row gets, is « nothing was asked »: a shop that sells no alcohol,
-- or an order placed before.
ALTER TABLE checkout_reservations ADD COLUMN age_confirmed_at TEXT;
ALTER TABLE orders ADD COLUMN age_confirmed_at TEXT;
