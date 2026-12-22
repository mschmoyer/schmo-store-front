/**
 * Transactional email through Resend's HTTP API.
 *
 * Optional: with no key configured nothing is sent and the caller is told so. Nothing in sign-in
 * depends on email arriving.
 */

/** What became of a message. */
export type EmailResult = 'sent' | 'not-configured' | 'failed';

/** A plain-text message. */
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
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
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text }),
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
