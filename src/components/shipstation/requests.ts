/** What the ShipStation card asks the server. Null always means nothing readable came back. */

import { fetchWithStepUp } from '@/components/auth/step-up';
import { sentence, type ConnectionTestAnswer, type Notice, type SyncAnswer } from './notices';

/**
 * Have the server call ShipStation with a key, or with whatever the store uses now.
 *
 * @param apiKey - The typed key. Omit to check the stored connection.
 * @returns What the route said.
 */
export async function testConnection(apiKey?: string): Promise<ConnectionTestAnswer | null> {
  try {
    const response = await fetch('/api/admin/integrations/shipstation/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey }),
    });
    return (await response.json()) as ConnectionTestAnswer;
  } catch {
    return null;
  }
}

/**
 * Sync everything now. A large catalog can take a few minutes.
 *
 * @returns What the route said.
 */
export async function syncEverything(): Promise<SyncAnswer | null> {
  try {
    const response = await fetch('/api/admin/sync/all', { method: 'POST' });
    return (await response.json()) as SyncAnswer;
  } catch {
    return null;
  }
}

/**
 * Delete the stored connection.
 *
 * @returns Whether it is certainly gone, and what to say.
 */
export async function disconnect(): Promise<{ gone: boolean; notice: Notice }> {
  try {
    const response = await fetchWithStepUp('/api/admin/integrations/shipstation', { method: 'DELETE' });
    const body = (await response.json()) as { success?: boolean; error?: string };
    if (response.ok && body.success) {
      return {
        gone: true,
        notice: {
          tone: 'success',
          title: 'ShipStation disconnected',
          text: 'Products you already imported are still in your store.',
        },
      };
    }
    // A 500 can follow the delete, so it is not a "no".
    if (body.error && response.status !== 500) {
      return {
        gone: false,
        notice: {
          tone: 'danger',
          title: 'ShipStation wasn’t disconnected',
          text: `${sentence(body.error)} Nothing was changed.`,
        },
      };
    }
  } catch {
    // No readable answer is not a "no" either.
  }
  return {
    gone: false,
    notice: {
      tone: 'danger',
      title: 'We couldn’t confirm the disconnect',
      text: 'We didn’t get a clear answer from the server. Reload this page to see whether ShipStation is still connected.',
    },
  };
}
