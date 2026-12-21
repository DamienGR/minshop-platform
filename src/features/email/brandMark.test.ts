import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '../orders/db';
import type { EmailMessage } from './provider';

/**
 * The SolistaShop mark in every e-mail the shop sends (ticket #350): the
 * merchant's carry the icon at the top and the mention under the footer,
 * whatever the shop says; a customer's carry the mention alone, in the HTML
 * and the text part, and none of it once `brand.poweredBy` is off.
 */

const ORIGIN = 'https://boutique.test';
const MENTION = 'Boutique créée avec SolistaShop';
const LINE = 'Boutique créée avec SolistaShop\u202f: https://studiomaestro.fr/solistashop';
const HEADER_ICON = `<img src="${ORIGIN}/brand/icon-64.png" width="32" height="32" alt="SolistaShop"`;
const MENTION_ICON = `<img src="${ORIGIN}/brand/icon-32.png" width="16" height="16" alt=""`;

const order = (overrides: Partial<Order> = {}): Order =>
  ({
    id: 105,
    public_id: 'ord_zdpyy315je',
    email: 'buyer@example.com',
    amount_total_cents: 2500,
    shipping_cents: 0,
    shipping_label: null,
    shipping_instructions: null,
    discount_cents: 0,
    discount_code: null,
    gift_card_cents: 0,
    tax_cents: 0,
    currency: 'eur',
    status: 'paid',
    payment_method: 'stripe',
    refunded_cents: 0,
    fulfillment_status: 'unfulfilled',
    tracking_carrier: null,
    tracking_number: null,
    tracking_url: null,
    delivery_method: null,
    ship_address: null,
    relay_point: null,
    vat_rate_bps: null,
    vat_amount_cents: null,
    vat_exemption: null,
    buyer_comment: null,
    fulfillment_date: null,
    fulfillment_slot: null,
    created_at: '2026-12-21 10:00:00',
    ...overrides,
  }) as Order;

const summary = {
  reference: 'VIR-ABC123',
  email: 'buyer@example.com',
  amountCents: 2500,
  shippingCents: 0,
  currency: 'eur',
  lines: [{ name: 'Bol', quantity: 1, priceCents: 2500 }],
  due: '24 décembre 2026 à 10:00',
};
const details = { holder: 'Atelier', iban: 'FR7630006000011234567890189', bic: null };

type Built = Record<'customer' | 'merchant', Record<string, (origin: string) => EmailMessage>>;

/** Every builder, loaded afresh with `brand.poweredBy` as given. */
async function builders(poweredBy: boolean): Promise<Built> {
  vi.resetModules();
  vi.doMock('../../config', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../config')>();
    const config = actual.getConfig();
    return { ...actual, getConfig: () => ({ ...config, brand: { poweredBy } }) };
  });
  const orders = await import('./orderConfirmation');
  const transfer = await import('./bankTransfer');
  const { contactMessageEmail } = await import('./contactMessage');
  const { guestLinkReissueEmail } = await import('./guestLinkReissue');
  const { loginLinkEmail } = await import('./loginLink');
  return {
    customer: {
      confirmation: (origin) => orders.orderConfirmationEmail(order(), [], origin, 'Atelier'),
      shipped: (origin) => orders.orderShippedEmail(order({ fulfillment_status: 'fulfilled' }), 'Atelier', null, origin),
      pickupReady: (origin) => orders.orderPickupReadyEmail(order({ delivery_method: 'pickup' }), 'Atelier', null, origin),
      refunded: (origin) => orders.orderRefundedEmail(order({ refunded_cents: 2500 }), 2500, 2500, 'Atelier', null, null, origin),
      transferInstructions: (origin) => transfer.bankTransferInstructionsEmail(summary, details, 'Atelier', null, origin),
      guestLinkReissue: (origin) => guestLinkReissueEmail(order(), 'Atelier', `${ORIGIN}/order/tok`, origin),
      loginLink: (origin) => loginLinkEmail('buyer@example.com', `${ORIGIN}/account/verify?token=x`, 'Atelier', origin),
    },
    merchant: {
      notification: (origin) => orders.orderNotificationEmail(order(), [], 'owner@example.com', origin, 'Atelier'),
      transferAwaited: (origin) =>
        transfer.bankTransferAwaitedEmail(summary, 'owner@example.com', 'Atelier', `${ORIGIN}/admin/orders`, origin),
      contact: (origin) =>
        contactMessageEmail(
          { name: 'Claire', email: 'claire@example.com', phone: '', reason: 'Sur mesure', message: 'Bonjour' },
          'owner@example.com',
          'Atelier',
          `${ORIGIN}/pages/contact`,
          origin,
        ),
    },
  };
}

afterEach(() => {
  vi.doUnmock('../../config');
  vi.resetModules();
});

describe('the SolistaShop mark in the e-mails', () => {
  it('covers every e-mail the shop builds', async () => {
    // A new e-mail joins the list below, or this fails: one shell call each.
    const sources = import.meta.glob(['./*.ts', '!./*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const shells = Object.values(sources).reduce((count, source) => count + (source.match(/(?<!function )\bemailShell\(\{/g) ?? []).length, 0);
    const all = await builders(true);
    expect(Object.keys(all.customer).length + Object.keys(all.merchant).length).toBe(shells);
  });

  it('puts the icon beside the shop’s name and the mention under every e-mail to the merchant', async () => {
    const { merchant } = await builders(true);
    for (const [name, build] of Object.entries(merchant)) {
      const { html, text } = build(ORIGIN);
      expect(html, name).toContain(HEADER_ICON);
      expect(html, name).toContain(MENTION_ICON);
      expect(html, name).toContain(`<a href="https://studiomaestro.fr/solistashop"`);
      expect(html, name).toContain(MENTION);
      expect(text.split('\n').slice(-2), name).toEqual(['', LINE]);
    }
  });

  it('gives a customer the mention alone, in the HTML and the text part', async () => {
    const { customer } = await builders(true);
    for (const [name, build] of Object.entries(customer)) {
      const { html, text } = build(ORIGIN);
      expect(html, name).not.toContain('icon-64.png');
      expect(html, name).toContain(MENTION_ICON);
      expect(html, name).toContain(`<a href="https://studiomaestro.fr/solistashop"`);
      expect(html, name).toContain(MENTION);
      expect(html.match(/SolistaShop/g), name).toHaveLength(1);
      expect(text.split('\n').slice(-2), name).toEqual(['', LINE]);
    }
  });

  it('keeps the words where the shop’s origin gives the image no address', async () => {
    const all = await builders(true);
    for (const [name, build] of [...Object.entries(all.customer), ...Object.entries(all.merchant)]) {
      const { html, text } = build('');
      expect(html, name).not.toContain('/brand/');
      expect(html, name).toContain(MENTION);
      expect(text, name).toContain(LINE);
    }
  });

  it('takes the mention out of every customer’s e-mail once the shop switches it off', async () => {
    const { customer, merchant } = await builders(false);
    for (const [name, build] of Object.entries(customer)) {
      const { html, text } = build(ORIGIN);
      expect(html, name).not.toMatch(/SolistaShop|studiomaestro|\/brand\//);
      expect(text, name).not.toMatch(/SolistaShop|studiomaestro/);
    }
    // The merchant's keep the mark whatever the shop says.
    for (const [name, build] of Object.entries(merchant)) {
      const { html, text } = build(ORIGIN);
      expect(html, name).toContain(HEADER_ICON);
      expect(html, name).toContain(MENTION);
      expect(text, name).toContain(LINE);
    }
  });
});
