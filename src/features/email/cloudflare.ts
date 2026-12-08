import type { EmailProvider, EmailMessage } from './provider';

/** Minimal shape of the Cloudflare `send_email` binding we use. */
export interface EmailBinding {
  send(message: {
    to: string;
    from: { email: string; name?: string };
    subject: string;
    html?: string;
    text?: string;
    /** The binding's own field (`EmailMessageBuilder.replyTo` in workers-types). */
    replyTo?: string;
    /** The binding's `EmailAttachment`, as a file to download. */
    attachments?: Array<{ disposition: 'attachment'; filename: string; type: string; content: Uint8Array }>;
  }): Promise<unknown>;
}

/**
 * Cloudflare Email Sending adapter. The `from` address must be on a domain
 * onboarded via `wrangler email sending enable <domain>`.
 */
export function createCloudflareEmail(
  binding: EmailBinding,
  from: { email: string; name: string },
): EmailProvider {
  return {
    async send(msg: EmailMessage): Promise<void> {
      await binding.send({
        to: msg.to,
        from,
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        ...(msg.replyTo ? { replyTo: msg.replyTo } : {}),
        ...(msg.attachments?.length
          ? {
              attachments: msg.attachments.map((file) => ({
                disposition: 'attachment' as const,
                filename: file.filename,
                type: file.contentType,
                content: file.content,
              })),
            }
          : {}),
      });
    },
  };
}
