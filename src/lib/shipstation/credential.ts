/**
 * What authorises a store's calls to ShipStation: an API key, or the merchant having signed in.
 *
 * Callers pass a credential through to `shipStationFetch` and never look inside it.
 */

/** A store's sign-in. Hands out a working access token and replaces it when it stops working. */
export interface OAuthSession {
  /** Different for every sign-in, so nothing remembered about one account is served for the next. */
  readonly cacheKey: string;
  /**
   * The current access token, renewed first if it is about to lapse.
   *
   * @param fetchImpl - Reaches the token endpoint.
   * @throws {ReconnectRequiredError} When only the merchant can fix it.
   */
  token(fetchImpl: typeof fetch): Promise<string>;
  /**
   * Replace the token last handed out, because ShipStation refused it.
   *
   * @param fetchImpl - Reaches the token endpoint.
   * @throws {ReconnectRequiredError} When only the merchant can fix it.
   */
  refresh(fetchImpl: typeof fetch): Promise<void>;
}

/** An API key, or a sign-in. */
export type ShipStationCredential = string | OAuthSession;

/** Shown wherever a lapsed sign-in stops something. */
export const RECONNECT_MESSAGE =
  'ShipStation has signed this store out. Reconnect it under Integrations.';

/** The sign-in is over, and no retry of ours will bring it back. */
export class ReconnectRequiredError extends Error {
  constructor() {
    super(RECONNECT_MESSAGE);
    this.name = 'ReconnectRequiredError';
  }
}
