import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { applyMigrations } from '../helpers/d1-schema.mjs';
import { setWorkersEnv } from '../helpers/workers-env.mjs';

/**
 * Gift cards with a balance (ticket #318, ADR 0040), against a real D1 that
 * carries every migration: a card sold becomes a code and its issue
 * movement; spent, its balance falls by what the order took; two checkouts
 * spending the same euros get them once; the VAT of an order a card paid is
 * taken on the full price of its articles, never on the cards it sells.
 *
 * Orders are settled through `recordPaidWebhookOrder`, the path every rail's
 * settlement shares, so the reservation's snapshot and its held spend are
 * read the way production reads them. Nothing here may reach the network.
 */

const ORIGIN = 'https://boutique.test';
const TODAY = new Date().toISOString().slice(0, 10);

const mf = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("ok") } }',
  compatibilityDate: '2026-07-20',
  d1Databases: ['DB'],
});

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ✗ ${name}\n    ${err.stack ?? err.message}`);
  }
};

const REAL_FETCH = globalThis.fetch;
try {
  globalThis.fetch = async (input) => {
    throw new Error(`gift-cards suite reached the network: ${String(input)}`);
  };
  const db = await mf.getD1Database('DB');
  await applyMigrations(db);
  setWorkersEnv({ DB: db });

  const { recordPaidWebhookOrder } = await import('../../src/features/orders/recordWebhook.ts');
  const { claimOrderIdentity } = await import('../../src/features/orders/guestAccess.ts');
  const { reserveInventory, releaseInventoryReservation } = await import(
    '../../src/features/orders/reservations.ts'
  );
  const { checkGiftCard, giftCardBalance, giftCardStillHolds, recreditGiftCard, giftCardRecredited, giftCardsSoldBy } =
    await import('../../src/features/giftCards/db.ts');
  const { vatIncludedCents } = await import('../../src/features/legal/vat.ts');

  const VAT = { rateBps: 2000, exemption: null };
  const insertProduct = async (slug, priceCents, giftCard) =>
    (
      await db
        .prepare(
          `INSERT INTO products (name, slug, price_cents, currency, stock, active, requires_shipping, gift_card, public_id)
           VALUES (?, ?, ?, 'eur', 100, 1, ?, ?, ?) RETURNING id`,
        )
        .bind(slug, slug, priceCents, giftCard ? 0 : 1, giftCard ? 1 : 0, `prod_${slug.padEnd(10, '0').slice(0, 10)}`)
        .first()
    ).id;
  const article = { id: await insertProduct('vase', 3000, false), name: 'Vase', priceCents: 3000 };
  const card = { id: await insertProduct('carte5000', 5000, true), name: 'Carte cadeau 50 €', priceCents: 5000 };

  /** Reserve lines, a card's spend held with them, as /checkout does. */
  const reserve = async (lines, giftCard = null) => {
    const { publicId } = await claimOrderIdentity(db);
    const items = lines.map(([product, quantity]) => ({
      productId: product.id,
      variantId: null,
      name: product.name,
      priceCents: product.priceCents,
      quantity,
      ...(product === card && { giftCard: true }),
    }));
    const held = await reserveInventory(
      db,
      publicId,
      items,
      3600,
      'demo',
      undefined,
      undefined,
      null,
      VAT,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      giftCard,
    );
    return { publicId, held };
  };
  /** Settle a reservation: `paidCents` by the rail, the card's spend folded into the discount. */
  const settle = async (publicId, { paidCents, giftCents = 0, method = 'demo' }) => {
    const session = `test_${publicId}`;
    await recordPaidWebhookOrder(
      {
        type: 'test.paid',
        order: {
          providerSessionId: session,
          publicId,
          reservationId: publicId,
          email: 'acheteur@example.test',
          amountTotalCents: paidCents,
          discountCents: giftCents,
          currency: 'eur',
        },
      },
      ORIGIN,
      method,
    );
    return db.prepare('SELECT * FROM orders WHERE provider_session_id = ?').bind(session).first();
  };
  const ledgerOf = async (cardId) =>
    (
      await db
        .prepare('SELECT kind, amount_cents FROM gift_card_ledger WHERE gift_card_id = ? ORDER BY id')
        .bind(cardId)
        .all()
    ).results;
  const findCard = async (orderId) =>
    db.prepare('SELECT * FROM gift_cards WHERE order_id = ? ORDER BY id').bind(orderId).first();

  let sold;
  let soldOrder;
  await check('a 50 € card bought becomes a code with a 50 € balance, and no VAT', async () => {
    const { publicId, held } = await reserve([[card, 1]]);
    assert.equal(held, true);
    soldOrder = await settle(publicId, { paidCents: 5000 });
    assert.ok(soldOrder, 'the order was recorded');
    sold = await findCard(soldOrder.id);
    assert.ok(sold, 'a card was issued');
    assert.match(sold.code, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.equal(sold.initial_cents, 5000);
    assert.match(sold.public_id, /^gft_/);
    assert.ok(sold.ends_on > TODAY, 'the card lasts past today');
    assert.deepEqual(await ledgerOf(sold.id), [{ kind: 'issue', amount_cents: 5000 }]);
    assert.equal(await giftCardBalance(db, sold.id), 5000);
    const line = await db.prepare('SELECT gift_card FROM order_items WHERE order_id = ?').bind(soldOrder.id).first();
    assert.equal(line.gift_card, 1);
    // An order of cards alone records no VAT split.
    assert.equal(soldOrder.vat_rate_bps, null);
    assert.equal(soldOrder.vat_amount_cents, null);
    assert.deepEqual(
      (await giftCardsSoldBy(db, soldOrder.id)).map((c) => c.code),
      [sold.code],
    );
  });

  await check('the field recognises the code, typed in lower case and spaced', async () => {
    const judged = await checkGiftCard(db, ` ${sold.code.toLowerCase().replaceAll('-', ' - ')} `, { timeZone: 'Europe/Paris' });
    assert.equal(judged?.ok, true);
    assert.equal(judged.card.balanceCents, 5000);
    assert.equal(await checkGiftCard(db, 'NOEL10', { timeZone: 'Europe/Paris' }), null);
  });

  await check('one field, two slots: a code and a card add up, a second card is refused', async () => {
    const { judgeCodeFields } = await import('../../src/features/giftCards/codeField.ts');
    await db
      .prepare("INSERT INTO discount_codes (public_id, code, kind, value, active) VALUES ('dsc_0000000001', 'NOEL10', 'percent', 10, 1)")
      .run();
    const base = { fieldPosted: true, discountableCents: 3000, currency: 'eur', timeZone: 'Europe/Paris' };
    const on = { discountsEnabled: true };
    const typedCard = await judgeCodeFields(db, on, { ...base, typed: sold.code.replaceAll('-', ''), carriedCard: '' });
    assert.deepEqual([typedCard.typedCard, typedCard.giftCard?.id, typedCard.discount, typedCard.error], [true, sold.id, null, null]);
    const both = await judgeCodeFields(db, on, { ...base, typed: 'noel10', carriedCard: sold.code });
    assert.deepEqual([both.discount?.amountCents, both.giftCard?.id, both.error], [300, sold.id, null]);
    // « Codes promo » off: the code is ignored, the card still pays.
    const off = await judgeCodeFields(db, { discountsEnabled: false }, { ...base, typed: 'NOEL10', carriedCard: sold.code });
    assert.deepEqual([off.discount, off.giftCard?.id], [null, sold.id]);
    const { publicId } = await reserve([[card, 1]]);
    const other = await findCard((await settle(publicId, { paidCents: 5000 })).id);
    const second = await judgeCodeFields(db, on, { ...base, typed: other.code, carriedCard: sold.code });
    assert.equal(second.giftCard, null);
    assert.match(second.error, /Une seule carte/);
    await db.prepare('UPDATE gift_cards SET active = 0 WHERE id = ?').bind(other.id).run();
  });

  let firstSpend;
  await check('spent 30 €, it pays a whole order and keeps 20 €; the VAT is on the full price', async () => {
    const { publicId, held } = await reserve([[article, 1]], { id: sold.id, cents: 3000, today: TODAY });
    assert.equal(held, true);
    // Held while the payment is open: the balance already says 20 €.
    assert.equal(await giftCardBalance(db, sold.id), 2000);
    firstSpend = await settle(publicId, { paidCents: 0, giftCents: 3000, method: 'gift_card' });
    assert.equal(firstSpend.payment_method, 'gift_card');
    assert.equal(firstSpend.amount_total_cents, 0);
    assert.equal(firstSpend.discount_cents, 0, 'the card is no discount');
    assert.equal(firstSpend.gift_card_id, sold.id);
    assert.equal(firstSpend.gift_card_cents, 3000);
    assert.equal(firstSpend.vat_rate_bps, 2000);
    assert.equal(firstSpend.vat_amount_cents, vatIncludedCents(3000, 2000));
    assert.equal(await giftCardBalance(db, sold.id), 2000);
    assert.deepEqual((await ledgerOf(sold.id)).map((m) => [m.kind, m.amount_cents]), [
      ['issue', 5000],
      ['spend', -3000],
    ]);
  });

  await check('spent 20 € more on a 30 € order, the payment pays the rest and the card is spent', async () => {
    const { publicId, held } = await reserve([[article, 1]], { id: sold.id, cents: 2000, today: TODAY });
    assert.equal(held, true);
    const order = await settle(publicId, { paidCents: 1000, giftCents: 2000 });
    assert.equal(order.amount_total_cents, 1000);
    assert.equal(order.gift_card_cents, 2000);
    assert.equal(order.vat_amount_cents, vatIncludedCents(3000, 2000), 'VAT on the 30 € of articles');
    assert.equal(await giftCardBalance(db, sold.id), 0);
  });

  await check('a third order is refused, by the field and by the reservation', async () => {
    const judged = await checkGiftCard(db, sold.code, { timeZone: 'Europe/Paris' });
    assert.deepEqual([judged?.ok, judged?.reason], [false, 'empty']);
    const { held } = await reserve([[article, 1]], { id: sold.id, cents: 100, today: TODAY });
    assert.equal(held, false);
    assert.equal(await giftCardStillHolds(db, { id: sold.id, cents: 100, today: TODAY }), false);
  });

  await check('replaying a settlement writes no second movement', async () => {
    const before = (await ledgerOf(sold.id)).length;
    await settle(firstSpend.public_id, { paidCents: 0, giftCents: 3000, method: 'gift_card' });
    assert.equal((await ledgerOf(sold.id)).length, before);
  });

  let second;
  await check('two checkouts spending the same euros: one gets them, released they come back', async () => {
    const { publicId } = await reserve([[card, 1]]);
    second = await findCard((await settle(publicId, { paidCents: 5000 })).id);
    const spend = { id: second.id, cents: 4000, today: TODAY };
    const [a, b] = await Promise.all([reserve([[article, 2]], spend), reserve([[article, 2]], spend)]);
    assert.equal([a.held, b.held].filter(Boolean).length, 1, 'exactly one hold');
    assert.equal(await giftCardBalance(db, second.id), 1000);
    await releaseInventoryReservation(db, (a.held ? a : b).publicId);
    assert.equal(await giftCardBalance(db, second.id), 5000);
  });

  await check('a mixed order keeps the VAT of its articles alone, and issues its card', async () => {
    const { publicId, held } = await reserve([[card, 1], [article, 1]]);
    assert.equal(held, true);
    const order = await settle(publicId, { paidCents: 8000 });
    assert.equal(order.vat_rate_bps, 2000);
    assert.equal(order.vat_amount_cents, vatIncludedCents(3000, 2000));
    const lines = (await db.prepare('SELECT gift_card FROM order_items WHERE order_id = ? ORDER BY id').bind(order.id).all())
      .results.map((l) => l.gift_card);
    assert.deepEqual(lines.sort(), [0, 1]);
    assert.ok(await findCard(order.id));
  });

  await check('two cards on one line become two codes', async () => {
    const { publicId } = await reserve([[card, 2]]);
    const order = await settle(publicId, { paidCents: 10000 });
    const cards = await giftCardsSoldBy(db, order.id);
    assert.equal(cards.length, 2);
    assert.notEqual(cards[0].code, cards[1].code);
  });

  await check('a refunded order gives its card its part back, once', async () => {
    assert.equal(await recreditGiftCard(db, firstSpend.id), true);
    assert.equal(await recreditGiftCard(db, firstSpend.id), false);
    assert.equal(await giftCardRecredited(db, firstSpend.id), true);
    assert.equal(await giftCardBalance(db, sold.id), 3000);
    // An order no card paid has nothing to give back.
    assert.equal(await recreditGiftCard(db, soldOrder.id), false);
  });

  await check('a card past its last day or switched off is refused by the reservation', async () => {
    await db.prepare("UPDATE gift_cards SET ends_on = date('now', '-1 day') WHERE id = ?").bind(second.id).run();
    assert.equal((await reserve([[article, 1]], { id: second.id, cents: 1000, today: TODAY })).held, false);
    const judged = await checkGiftCard(db, second.code, { timeZone: 'UTC' });
    assert.equal(judged?.reason, 'expired');
    await db.prepare('UPDATE gift_cards SET ends_on = NULL, active = 0 WHERE id = ?').bind(second.id).run();
    assert.equal((await reserve([[article, 1]], { id: second.id, cents: 1000, today: TODAY })).held, false);
    await db.prepare('UPDATE gift_cards SET active = 1 WHERE id = ?').bind(second.id).run();
    assert.equal((await reserve([[article, 1]], { id: second.id, cents: 1000, today: TODAY })).held, true);
  });
} finally {
  globalThis.fetch = REAL_FETCH;
  await mf.dispose();
}

if (failures > 0) {
  console.error(`\n${failures} gift card check(s) failed`);
  process.exit(1);
}
console.log('\nall gift card checks pass');
