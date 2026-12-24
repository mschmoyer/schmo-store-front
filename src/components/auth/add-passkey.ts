/** Registering a passkey, for the security page and for the step-up dialog. */

import { startRegistration } from '@simplewebauthn/browser';
import type { SendRequest } from './step-up';

const GENERIC_FAILURE = 'That didn’t work. Try again.';

/** The server said no, in words worth showing. */
class Refused extends Error {}

/**
 * Name a passkey after the device making it, so a list of them means something later.
 *
 * @returns E.g. `Mac`, or `Passkey`.
 */
function deviceName(): string {
  const match = /iPhone|iPad|Android|Mac|Windows|CrOS|Linux/.exec(navigator.userAgent)?.[0];
  return match === 'CrOS' ? 'Chromebook' : (match ?? 'Passkey');
}

/**
 * Create a passkey on this device and register it.
 *
 * @param request - Sends the calls; the dialog passes plain `fetch`, since it cannot open itself.
 * @returns New backup codes (`null` when the account already had some), or why it failed.
 */
export async function addPasskey(
  request: SendRequest
): Promise<{ backupCodes: string[] | null } | { error: string }> {
  const call = async <T>(method: string, body: unknown): Promise<T> => {
    const response = await request('/api/auth/mfa/passkeys', {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const parsed = (await response.json().catch(() => null)) as { data?: T; error?: string } | null;
    if (!response.ok) throw new Refused(parsed?.error ?? GENERIC_FAILURE);
    return parsed?.data as T;
  };

  try {
    const optionsJSON = await call<Parameters<typeof startRegistration>[0]['optionsJSON']>('POST', {});
    const response = await startRegistration({ optionsJSON });
    return await call<{ backupCodes: string[] | null }>('PUT', { response, name: deviceName() });
  } catch (failure) {
    if (failure instanceof Refused) return { error: failure.message };
    const name = failure instanceof Error ? failure.name : '';
    if (name === 'NotAllowedError') return { error: 'Passkey setup was cancelled.' };
    if (name === 'InvalidStateError') return { error: 'This device already has a passkey for your account.' };
    return { error: GENERIC_FAILURE };
  }
}
