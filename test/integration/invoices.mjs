/**
 * The numbered invoice (ADR 0036), issued at settlement, against a real D1
 * with every migration applied.
 *
 * The document and the numbers are units (src/features/invoices/); what only
 * a database shows is the part that spans the batch: the invoice written with
 * the order or not at all, its rank allocated by SQL under two settlements
 * that race, a redelivery that issues nothing, the specimens numbered apart,
 * the billing address carried by the reservation, and the triggers of
 * migration 0068 that refuse to change or delete what was issued — nor the
 * order an invoice names. Then what follows the batch: the credit notes of
 * refunds and the invoice that cancels one, the PDF attached to
 * the receipt, the lookups of the order page and the admin, and the archive
 * in the private bucket, which writes a file once and dates its row once.
 *
 * Run: node --experimental-strip-types test/integration/invoices.mjs
 */
import assert from 'node:assert/strict';
import { Miniflare } from 'miniflare';
import { applyMigrations } from '../helpers/d1-schema.mjs';
import { reserveInventory } from '../../src/features/orders/reservations.ts';
import { recordPaidOrder, getOrderByPublicId } from '../../src/features/orders/db.ts';
import { vatTerms } from '../../src/features/legal/vat.ts';
import { calendarDate } from '../../src/features/i18n/format.ts';
import { documentDigest, parseDocument } from '../../src/features/invoices/document.ts';
import { listOrderInvoices, hasIssuedDocuments, listOrderDocuments, getOrderDocument, listDocumentsPage } from '../../src/features/invoices/db.ts';
import { archiveKeys, archivePendingInvoices, orderInvoiceAttachment, refundCreditNoteAttachment } from '../../src/features/invoices/files.ts';
import { issueRefundDocuments } from '../../src/features/invoices/credit.ts';
import { floorsPending, reconcileFloors } from '../../src/features/invoices/floors.ts';
import { recordExternalRefund, syncProviderRefund, voidRecordedRefund } from '../../src/features/refunds/db.ts';
import { generatePublicId, publicIdToken } from '../../src/features/ids/publicId.ts';

const mf = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response("ok") } }',
  compatibilityDate: '2026-07-20',
  d1Databases: ['DB'],
});

const SELLER = {
  name: 'Marie Durand',
  legalForm: 'EI',
  capital: null,
  address: { line1: '12 rue des Lilas', line2: null, postal: '35000', city: 'Rennes', country: 'FR' },
  siren: '123456782',
  registration: 'RNE',
  vatNumber: null,
};
const TIME_ZONE = 'Europe/Paris';
const CONTEXT = {
  seller: SELLER,
  tradeName: 'Atelier des Lilas',
  prefix: 'F',
  specimen: false,
  timeZone: TIME_ZONE,
  exemptionMention: 'TVA non applicable, art. 293 B du CGI',
};
const YEAR = calendarDate(new Date(), TIME_ZONE).slice(0, 4);
const HOME = { name: 'Jean Martin', line1: '3 place du Marché', line2: null, city: 'Nantes', state: null, postal: '44000', country: 'FR' };

let failures = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ✗ ${name}\n    ${err.message}`);
  }
};

try {
  const db = await mf.getD1Database('DB');
  await applyMigrations(db);
  await db
    .prepare(
      `INSERT INTO products (public_id, name, slug, description, price_cents, currency, stock, active)
       VALUES ('prd_0000000001', 'Bol en grès', 'bol', '', 2400, 'eur', 100, 1)`,
    )
    .run();
  const product = await db.prepare("SELECT id FROM products WHERE slug = 'bol'").first();

  let sequence = 0;
  /** A checkout held, then paid: what every rail does, without the provider. */
  async function sell({ invoicing = CONTEXT, vat = vatTerms({ vatRateBps: 2000, vatExemption: null }), billAddress = null, method = 'stripe' } = {}) {
    const n = ++sequence;
    const publicId = generatePublicId('order');
    const items = [{ productId: product.id, variantId: null, name: 'Bol en grès', priceCents: 2400, quantity: 2 }];
    assert.ok(await reserveInventory(db, publicId, items, 1800, method, undefined, undefined, null, vat, null, HOME));
    if (billAddress) {
      await db.prepare('UPDATE checkout_reservations SET bill_address = ? WHERE public_id = ?').bind(JSON.stringify(billAddress), publicId).run();
    }
    const order = {
      providerSessionId: `sess_invoice_${n}`,
      publicId,
      reservationId: publicId,
      email: 'jean@example.com',
      amountTotalCents: 5390,
      shippingCents: 590,
      shippingLabel: 'Colissimo',
      deliveryMethod: 'shipping',
      currency: 'eur',
      paymentMethod: method,
      items,
      invoicing,
    };
    return { publicId, order, id: await recordPaidOrder(db, order) };
  }

  await check('a paid order gets its invoice in the same batch, numbered from 1 in its year', async () => {
    assert.equal(await hasIssuedDocuments(db), false);
    const { id, publicId } = await sell();
    const [invoice] = await listOrderInvoices(db, id);
    assert.equal(invoice.number, `F-${YEAR}-000001`);
    assert.equal(invoice.series, `F-${YEAR}`);
    assert.equal(invoice.seq, 1);
    assert.equal(invoice.kind, 'invoice');
    assert.equal(invoice.specimen, 0);
    assert.deepEqual(
      { total: invoice.total_cents, net: invoice.net_cents, vat: invoice.vat_cents, rate: invoice.vat_rate_bps },
      { total: 5390, net: 4492, vat: 898, rate: 2000 },
    );
    const order = await db.prepare('SELECT vat_amount_cents FROM orders WHERE id = ?').bind(id).first();
    assert.equal(invoice.vat_cents, order.vat_amount_cents, 'the invoice says the order’s VAT');
    assert.equal(invoice.digest, await documentDigest(invoice.document));
    const document = parseDocument(invoice.document);
    assert.equal(document.seller.siren, '123456782');
    assert.equal(document.order.reference, publicIdToken(publicId, 'order'));
    assert.ok(document.order.reference);
    assert.equal(document.issueDate, invoice.issue_date);
    assert.equal(document.buyer.name, 'Jean Martin');
    assert.equal(document.lines[0].designation, 'Bol en grès');
    assert.equal(await hasIssuedDocuments(db), true);
  });

  await check('a redelivered settlement issues nothing more', async () => {
    const { order, id } = await sell();
    assert.equal(await recordPaidOrder(db, order), null);
    assert.equal((await listOrderInvoices(db, id)).length, 1);
  });

  await check('two settlements that race take two numbers that follow', async () => {
    const before = await db.prepare(`SELECT MAX(seq) AS seq FROM invoices WHERE series = ?`).bind(`F-${YEAR}`).first();
    const [a, b, c] = await Promise.all([sell(), sell(), sell()]);
    const numbers = [];
    for (const sale of [a, b, c]) numbers.push((await listOrderInvoices(db, sale.id))[0].seq);
    assert.deepEqual(numbers.sort((x, y) => x - y), [before.seq + 1, before.seq + 2, before.seq + 3]);
    const { results } = await db.prepare('SELECT seq FROM invoices WHERE series = ? ORDER BY seq').bind(`F-${YEAR}`).all();
    assert.deepEqual(results.map((row) => row.seq), results.map((_, index) => index + 1), 'no gap, no duplicate');
  });

  await check('an order settled without a context, or without known VAT, gets no invoice', async () => {
    const off = await sell({ invoicing: null });
    assert.ok(off.id);
    assert.equal((await listOrderInvoices(db, off.id)).length, 0);
    const unknown = await sell({ vat: vatTerms({ vatRateBps: 0, vatExemption: null }) });
    assert.equal((await listOrderInvoices(db, unknown.id)).length, 0);
  });

  await check('a specimen is numbered in its own series, and takes no real number', async () => {
    const real = await db.prepare('SELECT COUNT(*) AS n FROM invoices WHERE specimen = 0').first();
    const { id } = await sell({ invoicing: { ...CONTEXT, specimen: true } });
    const [invoice] = await listOrderInvoices(db, id);
    assert.equal(invoice.number, `TEST-F-${YEAR}-000001`);
    assert.equal(invoice.specimen, 1);
    assert.equal(parseDocument(invoice.document).specimen, true);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM invoices WHERE specimen = 0').first()).n, real.n);
  });

  await check('under the franchise, the invoice carries no VAT and the mention', async () => {
    const { id } = await sell({ vat: vatTerms({ vatRateBps: 2000, vatExemption: 'franchise' }) });
    const [invoice] = await listOrderInvoices(db, id);
    assert.deepEqual({ vat: invoice.vat_cents, rate: invoice.vat_rate_bps, exemption: invoice.vat_exemption }, { vat: 0, rate: 0, exemption: 'franchise' });
    assert.deepEqual(parseDocument(invoice.document).mentions, ['TVA non applicable, art. 293 B du CGI']);
  });

  await check('the billing address rides the reservation to the order and the invoice, then the reservation forgets it', async () => {
    const billing = { name: 'Jeanne Martin', line1: '1 rue Haute', line2: null, city: 'Paris', state: null, postal: '75001', country: 'FR' };
    const { publicId, id } = await sell({ billAddress: billing });
    const order = await getOrderByPublicId(db, publicId);
    assert.deepEqual(JSON.parse(order.bill_address), billing);
    const document = parseDocument((await listOrderInvoices(db, id))[0].document);
    assert.equal(document.buyer.name, 'Jeanne Martin');
    assert.equal(document.buyer.address.city, 'Paris');
    assert.equal(document.buyer.delivery.city, 'Nantes');
    const held = await db.prepare('SELECT bill_address, ship_address FROM checkout_reservations WHERE public_id = ?').bind(publicId).first();
    assert.deepEqual({ ...held }, { bill_address: null, ship_address: null });
  });

  await check('Stripe’s billing address is used when the reservation carries none', async () => {
    const n = ++sequence;
    const publicId = generatePublicId('order');
    const items = [{ productId: product.id, variantId: null, name: 'Bol en grès', priceCents: 2400, quantity: 1 }];
    assert.ok(await reserveInventory(db, publicId, items, 1800, 'stripe', undefined, undefined, null, vatTerms({ vatRateBps: 2000, vatExemption: null })));
    const id = await recordPaidOrder(db, {
      providerSessionId: `sess_invoice_${n}`,
      publicId,
      reservationId: publicId,
      email: 'paul@example.com',
      amountTotalCents: 2400,
      currency: 'eur',
      paymentMethod: 'stripe',
      shippingAddress: null,
      billingAddress: { name: 'Paul Retrait', line1: '8 rue Basse', line2: null, city: 'Lyon', state: null, postal: '69001', country: 'FR' },
      items,
      invoicing: CONTEXT,
    });
    const document = parseDocument((await listOrderInvoices(db, id))[0].document);
    assert.equal(document.buyer.name, 'Paul Retrait');
    assert.equal(document.buyer.delivery, null);
  });

  await check('an issued invoice cannot be changed nor deleted; only its archive date is written, once', async () => {
    const invoice = await db.prepare('SELECT id FROM invoices ORDER BY id LIMIT 1').first();
    await assert.rejects(db.prepare('UPDATE invoices SET total_cents = 1 WHERE id = ?').bind(invoice.id).run(), /cannot be changed/);
    await assert.rejects(db.prepare("UPDATE invoices SET document = '{}' WHERE id = ?").bind(invoice.id).run(), /cannot be changed/);
    await assert.rejects(db.prepare('DELETE FROM invoices WHERE id = ?').bind(invoice.id).run(), /cannot be deleted/);
    await db.prepare("UPDATE invoices SET archived_at = datetime('now') WHERE id = ?").bind(invoice.id).run();
    await assert.rejects(db.prepare("UPDATE invoices SET archived_at = datetime('now') WHERE id = ?").bind(invoice.id).run(), /cannot be changed/);
    await assert.rejects(db.prepare('UPDATE invoices SET archived_at = NULL WHERE id = ?').bind(invoice.id).run(), /cannot be changed/);
  });

  await check('the order an invoice names cannot be deleted', async () => {
    const invoice = await db.prepare('SELECT order_id FROM invoices ORDER BY id LIMIT 1').first();
    await assert.rejects(db.prepare('DELETE FROM orders WHERE id = ?').bind(invoice.order_id).run(), /FOREIGN KEY/i);
  });
  const CREDIT = {
    seller: SELLER,
    tradeName: 'Atelier des Lilas',
    invoicePrefix: 'F',
    creditNotePrefix: 'AV',
    specimen: false,
    timeZone: TIME_ZONE,
  };
  const documentsOf = async (orderId) =>
    (await db.prepare('SELECT * FROM invoices WHERE order_id = ? ORDER BY id').bind(orderId).all()).results;

  await check('a refund recorded by hand gets a credit note on the invoice, once', async () => {
    // The refunds recorded so far (none) and those of orders without an invoice move the cursor and issue nothing.
    const plain = await sell({ invoicing: null });
    assert.equal((await recordExternalRefund(db, { orderId: plain.id, amountCents: 500, idempotencyKey: 'k-plain' })).ok, true);
    const { id } = await sell();
    const result = await recordExternalRefund(db, { orderId: id, amountCents: 1000, idempotencyKey: 'k-partial' });
    assert.equal(result.ok, true);
    assert.equal(await issueRefundDocuments(db, CREDIT), 1);
    assert.equal(await issueRefundDocuments(db, CREDIT), 0, 'a second pass issues nothing');
    assert.equal((await documentsOf(plain.id)).length, 0);
    const [invoice, note] = await documentsOf(id);
    assert.equal(note.kind, 'credit_note');
    assert.equal(note.number, `AV-${YEAR}-000001`);
    assert.equal(note.refund_id, result.refund.id);
    assert.equal(note.corrects_id, invoice.id);
    assert.deepEqual({ total: note.total_cents, vat: note.vat_cents, rate: note.vat_rate_bps }, { total: 1000, vat: 167, rate: 2000 });
    assert.equal(note.digest, await documentDigest(note.document));
    assert.deepEqual(parseDocument(note.document).corrects, { number: invoice.number, issueDate: invoice.issue_date });
  });

  await check('the provider’s refunds, partial then complete, credit the invoice’s VAT to the cent', async () => {
    const { id } = await sell();
    await syncProviderRefund(db, { orderId: id, cumulativeRefundedCents: 1001, provider: 'stripe', idempotencyKey: 'k-p1' });
    await syncProviderRefund(db, { orderId: id, cumulativeRefundedCents: 2002, provider: 'stripe', idempotencyKey: 'k-p2' });
    await syncProviderRefund(db, { orderId: id, cumulativeRefundedCents: 5390, provider: 'stripe', idempotencyKey: 'k-p3' });
    assert.equal(await issueRefundDocuments(db, CREDIT), 3);
    const [invoice, ...notes] = await documentsOf(id);
    assert.deepEqual(notes.map((note) => note.total_cents), [1001, 1001, 3388]);
    assert.equal(notes.reduce((sum, note) => sum + note.vat_cents, 0), invoice.vat_cents);
    assert.deepEqual(notes.map((note) => note.seq), [2, 3, 4], 'the credit notes follow in their own series');
    // The refund notice carries the note of the latest refund, as a PDF.
    const attached = await refundCreditNoteAttachment(db, id);
    assert.equal(attached.number, notes.at(-1).number);
    assert.equal(attached.attachment.filename, `avoir-${notes.at(-1).number}.pdf`);
    assert.equal(new TextDecoder().decode(attached.attachment.content.subarray(0, 5)), '%PDF-');
  });

  await check('a whole refund at once credits the invoice’s own lines', async () => {
    const { id } = await sell();
    await syncProviderRefund(db, { orderId: id, cumulativeRefundedCents: 5390, provider: 'stripe', idempotencyKey: 'k-whole' });
    await issueRefundDocuments(db, CREDIT);
    const [invoice, note] = await documentsOf(id);
    assert.deepEqual(parseDocument(note.document).lines, parseDocument(invoice.document).lines);
    assert.equal(note.vat_cents, invoice.vat_cents);
  });

  await check('a refund entry voided by mistake is answered by an invoice that cancels its credit note', async () => {
    const { id } = await sell();
    const recorded = await recordExternalRefund(db, { orderId: id, amountCents: 700, idempotencyKey: 'k-mistake' });
    await issueRefundDocuments(db, CREDIT);
    const voided = await voidRecordedRefund(db, { refundId: recorded.refund.id, idempotencyKey: 'k-void' });
    assert.equal(voided.ok, true);
    assert.equal(await issueRefundDocuments(db, CREDIT), 1);
    const [, note, cancelling] = await documentsOf(id);
    assert.equal(cancelling.kind, 'invoice');
    assert.match(cancelling.number, new RegExp(`^F-${YEAR}-\\d{6}$`));
    assert.equal(cancelling.corrects_id, note.id);
    assert.equal(cancelling.refund_id, voided.refund.id);
    assert.deepEqual({ total: cancelling.total_cents, vat: cancelling.vat_cents }, { total: note.total_cents, vat: note.vat_cents });
    assert.equal(await refundCreditNoteAttachment(db, id), null, 'a voided entry is not a refund to send a credit note for');
    // A later refund of the same order credits from what is really refunded.
    await recordExternalRefund(db, { orderId: id, amountCents: 5390, idempotencyKey: 'k-after' });
    await issueRefundDocuments(db, CREDIT);
    const last = (await documentsOf(id)).at(-1);
    assert.equal(last.kind, 'credit_note');
    assert.equal(last.vat_cents, (await documentsOf(id))[0].vat_cents);
  });

  /** The private bucket, in memory: what the archive wrote, and how often. */
  const stored = new Map();
  let puts = 0;
  const storage = {
    async put(key, data, contentType) {
      puts++;
      stored.set(key, { bytes: new Uint8Array(data), contentType });
    },
    async get(key) {
      const object = stored.get(key);
      return object ? { body: new Response(object.bytes).body, contentType: object.contentType } : null;
    },
    async delete(key) {
      stored.delete(key);
    },
    // R2 lists in key order, a page at a time: two keys a page, to go through the cursor.
    async list(prefix, cursor) {
      const keys = [...stored.keys()].filter((key) => key.startsWith(prefix)).sort();
      const start = cursor ? Number(cursor) : 0;
      const page = keys.slice(start, start + 2);
      return { keys: page, cursor: start + 2 < keys.length ? String(start + 2) : null };
    },
  };
  const text = (bytes) => new TextDecoder().decode(bytes);

  await check('the receipt’s attachment is the order’s invoice, as a PDF under its number', async () => {
    const { id } = await sell();
    const [invoice] = await listOrderInvoices(db, id);
    const found = await orderInvoiceAttachment(db, id);
    assert.equal(found.number, invoice.number);
    assert.equal(found.attachment.filename, `facture-${invoice.number}.pdf`);
    assert.equal(found.attachment.contentType, 'application/pdf');
    assert.ok(text(found.attachment.content.slice(0, 8)).startsWith('%PDF-1.4'));
    const none = await sell({ invoicing: null });
    assert.equal(await orderInvoiceAttachment(db, none.id), null);
  });

  await check('an order’s documents are found by their order, and only by it', async () => {
    const a = await sell();
    const b = await sell();
    const [summary] = await listOrderDocuments(db, a.id);
    assert.equal('document' in summary, false, 'a list carries no document text');
    assert.ok(await getOrderDocument(db, a.id, summary.number));
    assert.equal(await getOrderDocument(db, b.id, summary.number), null);
    const page = await listDocumentsPage(db, null, 2);
    assert.equal(page.length, 3, 'one row more than asked: there is a next page');
    assert.ok(page[0].id > page[1].id);
    assert.equal(page[0].order_public_id, b.publicId);
    const next = await listDocumentsPage(db, page[1].id, 2);
    assert.ok(next.every((row) => row.id < page[1].id));
  });

  await check('the archive copies every document once, with its digest, and dates each row once', async () => {
    const waiting = (await db.prepare('SELECT id FROM invoices WHERE archived_at IS NULL').all()).results.map((row) => row.id);
    const pending = waiting.length;
    assert.ok(pending > 0);
    // A file already in the bucket is never written again: a locked bucket would refuse it.
    const { id } = await sell();
    const [latest] = await listOrderInvoices(db, id);
    stored.set(archiveKeys(latest.number).pdf, { bytes: new Uint8Array([1]), contentType: 'application/pdf' });

    assert.equal(await archivePendingInvoices(db, storage, 100), pending + 1);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM invoices WHERE archived_at IS NULL').first()).n, 0);
    const { results } = await db.prepare('SELECT * FROM invoices WHERE archived_at IS NOT NULL').all();
    for (const row of results.filter((each) => waiting.includes(each.id) || each.id === latest.id)) {
      const keys = archiveKeys(row.number);
      const record = JSON.parse(text(stored.get(keys.json).bytes));
      assert.equal(record.digest, row.digest);
      assert.equal(record.document, row.document);
      assert.equal(await documentDigest(record.document), row.digest, 'the archive alone proves the document');
      if (row.id !== latest.id) assert.ok(text(stored.get(keys.pdf).bytes.slice(0, 8)).startsWith('%PDF'));
    }
    assert.deepEqual([...stored.get(archiveKeys(latest.number).pdf).bytes], [1], 'not overwritten');

    const before = puts;
    assert.equal(await archivePendingInvoices(db, storage, 100), 0);
    assert.equal(puts, before, 'a second pass writes nothing');
  });
  await check('a series continues past the floor a restore left it, never under it', async () => {
    await db.prepare('INSERT INTO invoice_floors (series, seq) VALUES (?, 500)').bind(`F-${YEAR}`).run();
    const { id } = await sell();
    const [invoice] = await listOrderInvoices(db, id);
    assert.equal(invoice.number, `F-${YEAR}-000501`);
    const next = await sell();
    assert.equal((await listOrderInvoices(db, next.id))[0].seq, 502);
  });

  await check('after a restore, the series pick up after the archive, and the request is cleared once read', async () => {
    // Issued before the database went back in time: in the archive, no longer in D1.
    const reached = (await db.prepare('SELECT MAX(seq) AS seq FROM invoices WHERE series = ?').bind(`F-${YEAR}`).first()).seq;
    stored.set(`invoices/F-${YEAR}-${String(reached + 3).padStart(6, '0')}.pdf`, { bytes: new Uint8Array([1]), contentType: 'application/pdf' });
    stored.set(`invoices/AV-${YEAR}-000090.json`, { bytes: new Uint8Array([1]), contentType: 'application/json' });
    stored.set('invoices/sans-numero.pdf', { bytes: new Uint8Array([1]), contentType: 'application/pdf' });
    await db.prepare("INSERT INTO settings (key, value) VALUES ('invoice_floors_pending', '1')").run();
    assert.equal(await floorsPending(db), true);

    const floors = await reconcileFloors(db, storage);
    assert.deepEqual(floors, [
      { series: `AV-${YEAR}`, seq: 90 },
      { series: `F-${YEAR}`, seq: reached + 3 },
    ]);
    assert.equal(await floorsPending(db), false);
    const { id } = await sell();
    assert.equal((await listOrderInvoices(db, id))[0].seq, reached + 4, 'never a number the archive holds');
    // A series the archive has not gone further in keeps its own continuation.
    assert.deepEqual(await reconcileFloors(db, storage), []);
  });
} finally {
  await mf.dispose();
}

if (failures > 0) {
  console.error(`✗ invoices: ${failures} check(s) failed`);
  process.exit(1);
}
console.log('✓ invoices: issued with the order, numbered without gap under a race, specimens apart, billing address carried, immutable once issued, credited on refund, attached and archived once');
