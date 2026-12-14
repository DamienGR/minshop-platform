-- Migration 0076: the day and slot of a pickup or a local delivery (ADR 0042;
-- ticket #315).
--
-- A rate of the shipping document may carry a calendar (schema 8): the buyer
-- picks a day and a slot of it at /checkout, before paying. The choice rides
-- on the reservation, as the relay point does (migration 0048), and
-- `recordPaidOrder` copies it onto the order: every rail that writes a
-- pending payment settles through that reservation, so the pending payment
-- needs no copy of its own.
--
-- `fulfillment_date` is 'YYYY-MM-DD' and `fulfillment_slot` 'HH:MM-HH:MM',
-- both in the shop's time zone, as the buyer read them. `fulfillment_rate` is
-- the label of the rate whose calendar the slot belongs to: a slot's places
-- are counted by rate, so a pickup and a local delivery each keep their own.
-- NULL, as every existing row gets, is an order with no day chosen.
--
-- A slot's places are COUNTED, never kept in a counter (ADR 0042, as a
-- discount code's uses, migration 0065): the paid orders of the slot that are
-- not fully refunded, plus the reservations that still hold it. The
-- reservation is written by the statement that takes the stock, guarded by
-- that count. The indexes below serve the count, the slots /checkout lists
-- over the days to come, and the admin's list of the orders to prepare on a
-- day, so none of them reads the order history.
ALTER TABLE checkout_reservations ADD COLUMN fulfillment_rate TEXT;
ALTER TABLE checkout_reservations ADD COLUMN fulfillment_date TEXT;
ALTER TABLE checkout_reservations ADD COLUMN fulfillment_slot TEXT;
ALTER TABLE orders ADD COLUMN fulfillment_rate TEXT;
ALTER TABLE orders ADD COLUMN fulfillment_date TEXT;
ALTER TABLE orders ADD COLUMN fulfillment_slot TEXT;

CREATE INDEX IF NOT EXISTS idx_orders_fulfillment
  ON orders (fulfillment_date, fulfillment_slot, fulfillment_rate);
CREATE INDEX IF NOT EXISTS idx_checkout_reservations_fulfillment
  ON checkout_reservations (fulfillment_date, fulfillment_slot, fulfillment_rate);
