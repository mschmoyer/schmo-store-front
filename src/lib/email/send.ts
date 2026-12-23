/**
 * Transactional email through Resend's HTTP API.
 *
 * Optional: with no key configured nothing is sent and the caller is told so. Nothing in sign-in or
 * checkout depends on email arriving.
 */

/** What became of a message. */
export type EmailResult = 'sent' | 'not-configured' | 'failed';

/** One message. */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Sent on behalf of a store: its name, from `orders@` on the domain in `EMAIL_FROM`. */
  storeName?: string;
  replyTo?: string;
  /** Resend delivers one message per key within 24 hours, so a retry cannot send twice. */
  idempotencyKey?: string;
}

/**
 * Build the sender for a store's email.
 *
 * The address stays on our domain because that is the only one we can sign for. Characters with a
 * meaning in an address header are dropped, so a store called `Acme <x@evil.test>` cannot replace it.
 *
 * @param configured - `EMAIL_FROM`, with or without a display name.
 * @param storeName - The merchant's store name.
 * @returns A From header value.
 */
function storeSender(configured: string, storeName: string): string {
  const domain = configured.replace(/>\s*$/, '').split('@').pop() ?? '';
  const name = storeName.replace(/[\p{Cc}"\\<>()[\]:;,@]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return `${name || 'Your order'} <orders@${domain}>`;
}

/**
 * Send one message.
 *
 * @param message - Recipient, subject and body.
 * @param fetchImpl - Injected fetch, for tests.
 * @returns The outcome. Never throws: a mail outage must not fail the action it describes.
 */
export async function sendEmail(
  message: EmailMessage,
  fetchImpl: typeof fetch = fetch
): Promise<EmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) return 'not-configured';

  try {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(message.idempotencyKey ? { 'Idempotency-Key': message.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: message.storeName === undefined ? from : storeSender(from, message.storeName),
        to: [message.to],
        subject: message.subject.replace(/\p{Cc}+/gu, ' '),
        text: message.text,
        html: message.html,
        reply_to: message.replyTo,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok) return 'sent';
    // Status only: Resend's error body can quote the recipient's address.
    console.error(`[email] Resend refused a message: HTTP ${response.status}`);
  } catch (error) {
    console.error('[email] send failed:', error instanceof Error ? error.name : 'unknown');
  }
  return 'failed';
}
