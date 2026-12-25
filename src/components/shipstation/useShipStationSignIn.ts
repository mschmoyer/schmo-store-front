'use client';

import * as React from 'react';
import { fetchWithStepUp } from '@/components/auth/step-up';

/** Starting a ShipStation sign-in, for whatever button does it. */
export interface ShipStationSignIn {
  /**
   * Leaves this page for ShipStation's, asking for a second step first when one is due.
   *
   * @returns Why it did not start, or null when the browser is on its way.
   */
  start: () => Promise<string | null>;
  busy: boolean;
}

/**
 * Send the merchant to sign in to ShipStation.
 *
 * @param returnTo - Which screen they come back to.
 * @returns {@link ShipStationSignIn}
 */
export function useShipStationSignIn(returnTo: 'admin' | 'onboarding'): ShipStationSignIn {
  const [busy, setBusy] = React.useState(false);

  const start = React.useCallback(async () => {
    setBusy(true);
    let refusal = 'We couldn’t reach the server. Check your connection and try again.';
    try {
      const response = await fetchWithStepUp('/api/shipstation/oauth/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnTo }),
      });
      const body = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
      if (response.ok && body.url) {
        // Stay busy: the page is about to go away.
        window.location.assign(body.url);
        return null;
      }
      refusal = body.error ?? 'We couldn’t open ShipStation’s sign-in. Try again in a moment.';
    } catch {
      // Nothing answered, which is what `refusal` already says.
    }
    setBusy(false);
    return refusal;
  }, [returnTo]);

  return { start, busy };
}
