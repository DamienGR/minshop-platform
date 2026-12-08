/**
 * Email port (ports-and-adapters), mirroring PaymentProvider / StorageProvider.
 * App code sends a message; the adapter (Cloudflare `EMAIL` binding today) handles
 * delivery.
 */
/** A file sent with a message (ADR 0036: an invoice's PDF, a few kilobytes). */
export interface EmailAttachment {
  filename: string;
  contentType: string;
  content: Uint8Array;
}

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * Stable per-notification key (e.g. `customer-receipt/42`). Adapters that
   * support provider-side dedupe send it (Resend, 24h window); the Cloudflare
   * binding has no equivalent and ignores it — there the outbox's sent-marker
   * is the only duplicate protection, and at-least-once means a crash between
   * send and mark can duplicate. Optional so ad-hoc sends (test email, refund
   * notices) need not invent one.
   */
  idempotencyKey?: string;
  /**
   * Where a reply goes, when it is not the sender. The contact form's message
   * is sent FROM the store (only the store's domain may send) and answered TO
   * the visitor who wrote it. One bare address, already validated: never a
   * display name, which would be a second free-text field in a header.
   */
  replyTo?: string;
  /**
   * Files sent with the message. The bytes must be the same on every retry:
   * Resend refuses a reused idempotency key whose payload changed, which is
   * why an invoice's PDF is deterministic.
   */
  attachments?: EmailAttachment[];
}

export interface EmailProvider {
  send(msg: EmailMessage): Promise<void>;
}
