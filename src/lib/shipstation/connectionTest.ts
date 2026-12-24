/**
 * Proving that a store can reach ShipStation, by reaching it.
 *
 * `GET /v2/warehouses`, routed through {@link shipStationFetch} so it inherits the retry and rate-limit
 * handling every other call has. Nothing here passes without a live answer (audit P0-2).
 */

import { shipStationFetch, type ShipStationFetchOptions } from './client';
import { RECONNECT_MESSAGE, type ShipStationCredential } from './credential';
import { maskApiKey } from './credentials';

/** Shape returned to the client. */
export interface ConnectionTestResult {
  success: boolean;
  /** Short, merchant-readable summary. */
  message: string;
  /** What to do about it, when the test failed. */
  suggestion?: string;
  details: {
    endpoint: string;
    /** Masked. Null when the store signed in instead. */
    apiKeyUsed: string | null;
    status?: number;
    warehousesFound?: number;
    attempts?: number;
  };
}

/**
 * Interpret a ShipStation response into merchant-readable advice.
 *
 * The 401-because-of-billing case is worth keeping: ShipStation returns 401 for a *valid* key on a
 * plan without warehouse access, and reporting that as "your key is wrong" sends merchants hunting
 * for a problem they do not have.
 *
 * @param status - HTTP status returned by ShipStation.
 * @param body - Response body, when available.
 * @param signedIn - The store signed in, so advice about a key would mean nothing to them.
 * @returns Message and suggestion.
 */
export function interpretTestFailure(
  status: number,
  body?: string,
  signedIn = false
): { message: string; suggestion: string; treatAsSuccess: boolean } {
  const mentionsBilling = /billing|upgrade|plan/i.test(body ?? '');

  if (status === 401 && mentionsBilling) {
    return {
      message:
        `${signedIn ? 'You are signed in' : 'API key is valid'}. ShipStation says this plan does not ` +
        'include warehouse access.',
      suggestion: 'Upgrade the ShipStation plan for full API access. Order push will still work.',
      treatAsSuccess: true
    };
  }

  if (signedIn && (status === 401 || status === 403)) {
    return {
      message: status === 401 ? RECONNECT_MESSAGE : 'Your ShipStation sign-in is not allowed to read warehouses.',
      suggestion: 'Reconnect, signing in to ShipStation as someone who can see the whole account.',
      treatAsSuccess: false
    };
  }

  switch (status) {
    case 401:
      return {
        message: 'ShipStation rejected the API key.',
        suggestion:
          'Check the key in ShipStation under Settings → Account → API Settings, and make sure it ' +
          'has not been revoked or regenerated.',
        treatAsSuccess: false
      };
    case 403:
      return {
        message: 'The API key is valid but not permitted to read warehouses.',
        suggestion: 'Grant the key read access, or use a key with full API scope.',
        treatAsSuccess: false
      };
    case 404:
      return {
        message: 'ShipStation returned 404 for /v2/warehouses.',
        suggestion:
          'This usually means the account is on the legacy V1 API. RebelShops integrates with V2 only.',
        treatAsSuccess: false
      };
    case 429:
      return {
        message: 'ShipStation is rate-limiting this account.',
        suggestion: 'Wait a minute and test again. Sync retries automatically when this happens.',
        treatAsSuccess: false
      };
    case 0:
      return {
        message: 'Could not reach ShipStation.',
        suggestion:
          'This is a network problem between RebelShops and ShipStation, not a problem with your ' +
          'connection. Try again shortly.',
        treatAsSuccess: false
      };
    default:
      return {
        message: `ShipStation returned HTTP ${status}.`,
        suggestion: 'If this persists, check status.shipstation.com before changing anything here.',
        treatAsSuccess: false
      };
  }
}

/**
 * Run a live credential check.
 *
 * Exported so tests can drive every branch with an injected fetch.
 *
 * @param credential - The key or sign-in to test. Null when there is none.
 * @param network - Injected network primitives.
 * @returns The test result.
 */
export async function runConnectionTest(
  credential: ShipStationCredential | null,
  network: Pick<ShipStationFetchOptions, 'fetchImpl' | 'sleepImpl' | 'maxAttempts' | 'timeoutMs'> = {}
): Promise<ConnectionTestResult> {
  const endpoint = 'https://api.shipstation.com/v2/warehouses';

  if (!credential) {
    return {
      success: false,
      message: 'ShipStation is not connected.',
      suggestion: 'Connect it, then test again.',
      details: { endpoint, apiKeyUsed: null }
    };
  }

  const apiKeyUsed = typeof credential === 'string' ? maskApiKey(credential) : null;
  const response = await shipStationFetch<{ warehouses?: unknown[] }>('/v2/warehouses', {
    credential,
    operation: 'connection test',
    // A merchant is watching this spinner: fail fast rather than grinding through four attempts.
    maxAttempts: 2,
    timeoutMs: 10_000,
    ...network
  });

  if (response.ok) {
    const count = response.data.warehouses?.length ?? 0;
    return {
      success: true,
      message:
        count > 0
          ? `Connected. ShipStation returned ${count} warehouse${count === 1 ? '' : 's'}.`
          : 'Connected. This account has no warehouses yet.',
      details: {
        endpoint,
        apiKeyUsed,
        status: response.status,
        warehousesFound: count,
        attempts: response.attempts
      }
    };
  }

  const verdict = interpretTestFailure(response.status, response.body, typeof credential !== 'string');

  return {
    success: verdict.treatAsSuccess,
    message: verdict.message,
    suggestion: verdict.treatAsSuccess ? undefined : verdict.suggestion,
    details: {
      endpoint,
      apiKeyUsed,
      status: response.status,
      attempts: response.attempts
    }
  };
}
