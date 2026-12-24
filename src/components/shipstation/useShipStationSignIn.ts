'use client';

import * as React from 'react';
import { fetchWithStepUp } from '@/components/auth/step-up';

/** Starting a ShipStation sign-in, for whatever button does it. */
export interface ShipStationSignIn {
  /** Leaves this page for ShipStation's, asking for a second step first when one is due. */
  start: () => Promise<void>;
  busy: boolean;
  /** Why it did not start. */
  error: string | null;
}

/**
 * Send the merchant to sign in to ShipStation.
 *
 * @param returnTo - Which screen they come back to.
 * @returns {@link ShipStationSignIn}
 */
export function useShipStationSignIn(returnTo: 'admin' | 'onboarding'): ShipStationSignIn {
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const start = React.useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await fetchWithStepUp('/api/shipstation/oauth/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ returnTo }),
      });
      const body = (await response.json()) as { url?: string; error?: string };
      if (response.ok && body.url) {
        // Stay busy: the page is about to go away.
        window.location.assign(body.url);
        return;
      }
      setError(body.error ?? 'We couldn’t open ShipStation’s sign-in. Try again in a moment.');
    } catch {
      setError('We couldn’t reach the server. Check your connection and try again.');
    }
    setBusy(false);
  }, [returnTo]);

  return { start, busy, error };
}
