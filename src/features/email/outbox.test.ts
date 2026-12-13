import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { D1Database } from '@cloudflare/workers-types';

// The outbox's collaborators are mocked; what is under test here is the state
// machine — claim exclusivity, sent/skipped/dead transitions, retry counting.
// The SQL itself runs for real in test/integration/reservations.mjs (row birth in
// the order batch) and the wrangler integration gate.
vi.mock('./index', () => ({ getEmailProvider: vi.fn() }));
vi.mock('../orders/db', () => ({ getOrder: vi.fn(), listOrderItemsWithImages: vi.fn() }));
vi.mock('../settings/db', () => ({ getStoreSettings: vi.fn() }));
vi.mock('./orderConfirmation', () => ({
  orderConfirmationEmail: vi.fn(() => ({ to: 'c@x', subject: 'r', html: '', text: '' })),
  orderNotificationEmail: vi.fn(() => ({ to: 'o@x', subject: 'n', html: '', text: '' })),
  orderShippedEmail: vi.fn(() => ({ to: 'c@x', subject: 'shipped', html: '', text: '' })),
  orderPickupReadyEmail: vi.fn(() => ({ to: 'c@x', subject: 'ready', html: '', text: '' })),
}));
vi.mock('../invoices/files.ts', () => ({ orderInvoiceAttachment: vi.fn(async () => null) }));
vi.mock('../orders/guestAccess.ts', () => ({
  guestOrderUrl: vi.fn(async () => null),
  getGuestAccess: vi.fn(async () => null),
}));

import { deliverOrderNotifications } from './outbox';
import { getEmailProvider } from './index';
import { getOrder, listOrderItemsWithImages } from '../orders/db';
import { getGuestAccess } from '../orders/guestAccess.ts';
import { orderInvoiceAttachment } from '../invoices/files.ts';
import { orderConfirmationEmail } from './orderConfirmation';

interface Row {
  order_id: number;
  kind: string;
  state: string;
  attempts: number;
  lease_expires_at: string | null;
  last_error: string | null;
}

/**
 * Tiny in-memory stand-in for the order_notifications table, interpreting the
 * exact statements outbox.ts issues (recognized by their SET clauses). Leases
 * are compared as ISO strings, same as SQLite's datetime() text ordering.
 */
function fakeDb(rows: Row[]): D1Database {
  const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
  const find = (id: number, kind: string) => rows.find((r) => r.order_id === id && r.kind === kind);
  return {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async first() {
              if (sql.includes("SET state = 'processing'")) {
                const [id, kind] = args as [number, string];
                const r = find(id, kind);
                if (!r || r.attempts >= 5) return null;
                const claimable =
                  r.state === 'pending' ||
                  (r.state === 'processing' && r.lease_expires_at != null && r.lease_expires_at < now());
                if (!claimable) return null;
                r.state = 'processing';
                r.attempts += 1;
                r.lease_expires_at = '9999-12-31 00:00:00';
                return { attempts: r.attempts };
              }
              throw new Error(`unexpected first(): ${sql}`);
            },
            async run() {
              if (sql.includes("SET state = 'dead'")) {
                // The park: abandoned claim with attempts exhausted.
                const [id, kind] = args as [number, string];
                const r = find(id, kind);
                if (
                  r?.state === 'processing' &&
                  r.lease_expires_at != null &&
                  r.lease_expires_at < now() &&
                  r.attempts >= 5
                ) {
                  Object.assign(r, {
                    state: 'dead',
                    lease_expires_at: null,
                    last_error: r.last_error ?? 'delivery repeatedly interrupted (lease expired)',
                  });
                }
                return {};
              }
              // Completion updates carry the fencing token as the last bind.
              if (sql.includes("state = 'sent'") || sql.includes("SET state = 'sent'")) {
                const [id, kind, attempts] = args as [number, string, number];
                const r = find(id, kind);
                if (r?.state === 'processing' && r.attempts === attempts)
                  Object.assign(r, { state: 'sent', lease_expires_at: null, last_error: null });
                return {};
              }
              if (sql.includes("SET state = 'skipped'")) {
                const [id, kind, attempts] = args as [number, string, number];
                const r = find(id, kind);
                if (r?.state === 'processing' && r.attempts === attempts)
                  Object.assign(r, { state: 'skipped', lease_expires_at: null });
                return {};
              }
              if (sql.startsWith(`UPDATE order_notifications\n          SET state = ?`)) {
                const [state, err, id, kind, attempts] = args as [string, string, number, string, number];
                const r = find(id, kind);
                if (r?.state === 'processing' && r.attempts === attempts)
                  Object.assign(r, { state, last_error: err, lease_expires_at: null });
                return {};
              }
              throw new Error(`unexpected run(): ${sql}`);
            },
            async all() {
              // listUndeliveredKinds: the order's claimable kinds, so the
              // deliverer can pick up versioned reissue rows too.
              if (sql.includes('SELECT kind FROM order_notifications')) {
                const [id] = args as [number];
                return {
                  results: rows
                    .filter(
                      (r) =>
                        r.order_id === id &&
                        (r.state === 'pending' ||
                          (r.state === 'processing' &&
                            r.lease_expires_at != null &&
                            r.lease_expires_at < now())),
                    )
                    .map((r) => ({ kind: r.kind })),
                };
              }
              // giftCardsSoldBy: the cards a receipt carries (ADR 0040); none here.
              if (sql.includes('FROM gift_cards WHERE order_id = ?')) return { results: [] };
              throw new Error(`unexpected all(): ${sql}`);
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

const SETTINGS = {
  emailNotifyTo: 'owner@example.com',
  storeName: 'Test Shop',
  imageDelivery: 'original',
} as never;

const PUBLIC_ID = 'a3d54f80-9c1e-4b7d-8f2a-6c0d9e1b2a34';
const ORDER = { id: 7, public_id: PUBLIC_ID, email: 'buyer@example.com', payment_method: 'stripe' };

function freshRows(): Row[] {
  return ['customer-receipt', 'owner-notification'].map((kind) => ({
    order_id: 7,
    kind,
    state: 'pending',
    attempts: 0,
    lease_expires_at: null,
    last_error: null,
  }));
}

describe('deliverOrderNotifications', () => {
  const send = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getEmailProvider).mockResolvedValue({ send });
    vi.mocked(getOrder).mockResolvedValue(ORDER as never);
    vi.mocked(listOrderItemsWithImages).mockResolvedValue([] as never);
    send.mockResolvedValue(undefined);
  });

  it('sends both kinds and marks them sent, keyed on the globally-unique public id', async () => {
    const rows = freshRows();
    await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
    expect(rows.map((r) => r.state)).toEqual(['sent', 'sent']);
    // public_id, NOT the numeric row id: D1 ids restart per store, and two
    // stores sharing a Resend account must never mint the same key.
    expect(send.mock.calls.map(([m]) => m.idempotencyKey)).toEqual([
      `customer-receipt/${PUBLIC_ID}`,
      `owner-notification/${PUBLIC_ID}`,
    ]);
  });

  it('attaches the order’s invoice to the receipt alone (ADR 0036)', async () => {
    const attachment = { filename: 'facture-F-2026-000001.pdf', contentType: 'application/pdf', content: new Uint8Array([37]) };
    vi.mocked(orderInvoiceAttachment).mockResolvedValueOnce({ number: 'F-2026-000001', attachment });
    await deliverOrderNotifications(fakeDb(freshRows()), 7, 'https://x', SETTINGS);
    expect(send.mock.calls[0][0].attachments).toEqual([attachment]);
    expect(vi.mocked(orderConfirmationEmail).mock.calls[0][6]).toBe('F-2026-000001');
    expect(send.mock.calls[1][0].attachments).toBeUndefined();
  });

  it('sends the receipt without a PDF it cannot draw', async () => {
    vi.mocked(orderInvoiceAttachment).mockRejectedValueOnce(new Error('unreadable'));
    const rows = freshRows();
    await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
    expect(rows.map((r) => r.state)).toEqual(['sent', 'sent']);
    expect(send.mock.calls[0][0].attachments).toBeUndefined();
  });

  it('falls back to the numeric id only for legacy orders without a public id', async () => {
    vi.mocked(getOrder).mockResolvedValue({ ...ORDER, public_id: null } as never);
    const rows = freshRows();
    await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
    expect(send.mock.calls.map(([m]) => m.idempotencyKey)).toEqual([
      'customer-receipt/7',
      'owner-notification/7',
    ]);
  });

  it('is a no-op on a second pass (claim exclusivity)', async () => {
    const rows = freshRows();
    const db = fakeDb(rows);
    await deliverOrderNotifications(db, 7, 'https://x', SETTINGS);
    await deliverOrderNotifications(db, 7, 'https://x', SETTINGS);
    expect(send).toHaveBeenCalledTimes(2); // not 4
  });

  it('skips the customer receipt for demo orders, still notifies the owner', async () => {
    vi.mocked(getOrder).mockResolvedValue({ ...ORDER, payment_method: 'demo' } as never);
    const rows = freshRows();
    await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
    expect(rows.map((r) => r.state)).toEqual(['skipped', 'sent']);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('skips both when email is disabled, without consuming retries as failures', async () => {
    vi.mocked(getEmailProvider).mockResolvedValue(null);
    const rows = freshRows();
    await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
    expect(rows.map((r) => r.state)).toEqual(['skipped', 'skipped']);
    expect(send).not.toHaveBeenCalled();
  });

  it('releases a failed send back to pending with the error recorded', async () => {
    send.mockRejectedValueOnce(new Error('smtp down'));
    const rows = freshRows();
    await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
    expect(rows[0]).toMatchObject({ state: 'pending', attempts: 1, last_error: 'smtp down' });
    expect(rows[1].state).toBe('sent'); // one kind's failure never blocks the other
  });

  it('parks a row as dead once attempts are exhausted', async () => {
    send.mockRejectedValue(new Error('hard bounce'));
    const rows = freshRows();
    const db = fakeDb(rows);
    for (let i = 0; i < 5; i++) await deliverOrderNotifications(db, 7, 'https://x', SETTINGS);
    expect(rows[0]).toMatchObject({ state: 'dead', attempts: 5 });
    await deliverOrderNotifications(db, 7, 'https://x', SETTINGS);
    expect(rows[0].attempts).toBe(5); // dead rows are never re-claimed
  });

  it('parks an abandoned claim as dead once its attempts are spent', async () => {
    // The waitUntil-cancellation shape: the worker died mid-send five times —
    // attempts were consumed at claim time, but no completion mark ever ran.
    // The row sits in processing with an expired lease and must be parked,
    // not silently reclaimed forever (and never sent again).
    const rows = freshRows();
    rows[0] = { ...rows[0], state: 'processing', attempts: 5, lease_expires_at: '2000-01-01 00:00:00' };
    rows[1].state = 'sent';
    await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
    expect(rows[0]).toMatchObject({ state: 'dead', attempts: 5 });
    expect(rows[0].last_error).toMatch(/interrupted/);
    expect(send).not.toHaveBeenCalled();
  });

  it("fences a stale claim: attempt 1 completing late cannot overwrite attempt 2's live claim", async () => {
    const rows = freshRows();
    rows[1].state = 'sent';
    const db = fakeDb(rows);
    // Worker A: claim succeeds (attempts=1), but its send hangs past the lease.
    let releaseA!: () => void;
    send.mockImplementationOnce(
      () => new Promise<void>((resolve) => { releaseA = () => resolve(); }),
    );
    const a = deliverOrderNotifications(db, 7, 'https://x', SETTINGS);
    await vi.waitFor(() => expect(rows[0].attempts).toBe(1));
    // A's lease expires; worker B reclaims (attempts=2) and is mid-send.
    rows[0].lease_expires_at = '2000-01-01 00:00:00';
    let releaseB!: () => void;
    send.mockImplementationOnce(
      () => new Promise<void>((resolve) => { releaseB = () => resolve(); }),
    );
    const b = deliverOrderNotifications(db, 7, 'https://x', SETTINGS);
    await vi.waitFor(() => expect(rows[0].attempts).toBe(2));
    // A's send finally resolves — its markSent carries token 1, row is at 2.
    releaseA();
    await a;
    expect(rows[0].state).toBe('processing'); // B's live claim untouched
    expect(rows[0].lease_expires_at).not.toBeNull();
    // B completes normally with the matching token.
    releaseB();
    await b;
    expect(rows[0].state).toBe('sent');
  });

  it('delivers a guest-link reissue whose generation matches the registry', async () => {
    const ordPublicId = 'ord_h5tm8qp3vn';
    vi.mocked(getOrder).mockResolvedValue({ ...ORDER, public_id: ordPublicId } as never);
    vi.mocked(getGuestAccess).mockResolvedValue({
      order_public_id: ordPublicId,
      access_token: 'otk_zZ11abCDefGHijKLmnpQ',
      generation: 2,
      created_at: '',
      rotated_at: null,
    } as never);
    const rows: Row[] = [
      { order_id: 7, kind: 'guest-link-reissue:2', state: 'pending', attempts: 0, lease_expires_at: null, last_error: null },
    ];
    await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
    expect(rows[0].state).toBe('sent');
    // Its own versioned idempotency key — a second reissue can never collide.
    expect(send.mock.calls[0][0].idempotencyKey).toBe(`guest-link-reissue:2/${ordPublicId}`);
    // The email is the only place the rotated token travels.
    expect(send.mock.calls[0][0].text).toContain('otk_zZ11abCDefGHijKLmnpQ');
  });

  it('skips (never sends) a stale reissue event superseded by a newer generation', async () => {
    const ordPublicId = 'ord_h5tm8qp3vn';
    vi.mocked(getOrder).mockResolvedValue({ ...ORDER, public_id: ordPublicId } as never);
    // The registry has moved on to generation 3; the queued event says 2.
    vi.mocked(getGuestAccess).mockResolvedValue({
      order_public_id: ordPublicId,
      access_token: 'otk_zZ11abCDefGHijKLmnpQ',
      generation: 3,
      created_at: '',
      rotated_at: null,
    } as never);
    const rows: Row[] = [
      { order_id: 7, kind: 'guest-link-reissue:2', state: 'pending', attempts: 0, lease_expires_at: null, last_error: null },
    ];
    await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
    expect(rows[0].state).toBe('skipped');
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses to deliver a reissue for an order without a customer email', async () => {
    vi.mocked(getOrder).mockResolvedValue({
      ...ORDER,
      public_id: 'ord_h5tm8qp3vn',
      email: null,
    } as never);
    const rows: Row[] = [
      { order_id: 7, kind: 'guest-link-reissue:1', state: 'pending', attempts: 0, lease_expires_at: null, last_error: null },
    ];
    await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
    expect(rows[0].state).toBe('skipped');
    expect(send).not.toHaveBeenCalled();
  });

  describe('a pickup is ready, never on its way (ticket #238)', () => {
    const row = (kind: string): Row => ({
      order_id: 7,
      kind,
      state: 'pending',
      attempts: 0,
      lease_expires_at: null,
      last_error: null,
    });
    const fulfilled = (delivery_method: string | null) =>
      vi.mocked(getOrder).mockResolvedValue({ ...ORDER, fulfillment_status: 'fulfilled', delivery_method } as never);

    it('sends the ready notice for a pickup, under its own key', async () => {
      fulfilled('pickup');
      const rows = [row('order-pickup-ready')];
      await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
      expect(rows[0].state).toBe('sent');
      expect(send.mock.calls[0][0]).toMatchObject({ subject: 'ready', idempotencyKey: `order-pickup-ready/${PUBLIC_ID}` });
    });

    it('turns a shipped notice queued for a pickup into the ready one, under the same key', async () => {
      // Queued by a path that did not ask (a core before #238, a label run):
      // the buyer still gets one notice, and the true one.
      fulfilled('pickup');
      const rows = [row('order-shipped'), row('order-pickup-ready')];
      await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
      expect(send.mock.calls.map(([m]) => m.subject)).toEqual(['ready', 'ready']);
      // One key for both: Resend delivers the second as the first.
      expect(new Set(send.mock.calls.map(([m]) => m.idempotencyKey))).toEqual(
        new Set([`order-pickup-ready/${PUBLIC_ID}`]),
      );
      expect(send.mock.calls.some(([m]) => m.subject === 'shipped')).toBe(false);
    });

    it('skips a ready notice for an order that is shipped, and ships it as before', async () => {
      fulfilled('shipping');
      const rows = [row('order-pickup-ready'), row('order-shipped')];
      await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
      expect(rows.map((r) => r.state)).toEqual(['skipped', 'sent']);
      expect(send.mock.calls[0][0]).toMatchObject({ subject: 'shipped', idempotencyKey: `order-shipped/${PUBLIC_ID}` });
    });

    it('skips the ready notice of a pickup made not ready again before the send', async () => {
      vi.mocked(getOrder).mockResolvedValue({
        ...ORDER,
        fulfillment_status: 'unfulfilled',
        delivery_method: 'pickup',
      } as never);
      const rows = [row('order-pickup-ready')];
      await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
      expect(rows[0].state).toBe('skipped');
      expect(send).not.toHaveBeenCalled();
    });
  });

  it('reclaims an expired lease from a dead deliverer', async () => {
    const rows = freshRows();
    rows[0].state = 'processing';
    rows[0].lease_expires_at = '2000-01-01 00:00:00';
    rows[1].state = 'sent';
    await deliverOrderNotifications(fakeDb(rows), 7, 'https://x', SETTINGS);
    expect(rows[0].state).toBe('sent');
  });
});
