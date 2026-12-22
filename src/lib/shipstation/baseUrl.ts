/**
 * Where ShipStation lives.
 *
 * Everything that calls ShipStation asks here, so `npm run dev` can be pointed at
 * `scripts/mock-shipstation.mjs` and the whole integration exercised without an account.
 */

/** The real API. */
export const SHIPSTATION_API_BASE = 'https://api.shipstation.com';

/**
 * The API origin to call.
 *
 * `SHIPSTATION_MOCK_URL` is honoured only under `next dev`, and only for a loopback address. Every
 * merchant's API key is sent to whatever this returns, so a stray variable must not be able to
 * redirect it: in a built artefact `NODE_ENV` is inlined and the branch below is dead code.
 *
 * @returns An origin with no trailing slash.
 */
export function shipStationBaseUrl(): string {
  if (process.env.NODE_ENV !== 'development') return SHIPSTATION_API_BASE;
  const mock = process.env.SHIPSTATION_MOCK_URL?.trim();
  if (!mock) return SHIPSTATION_API_BASE;
  try {
    const url = new URL(mock);
    return ['localhost', '127.0.0.1'].includes(url.hostname) ? url.origin : SHIPSTATION_API_BASE;
  } catch {
    return SHIPSTATION_API_BASE;
  }
}
