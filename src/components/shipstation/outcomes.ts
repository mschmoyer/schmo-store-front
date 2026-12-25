/** How a trip to ShipStation's sign-in ended, and what to tell the merchant about it. */

/** Carried back in `?shipstation=`. */
export type SignInOutcome = 'connected' | 'declined' | 'expired' | 'unusable' | 'failed';

/** What {@link readSignInResult} finds. */
export interface SignInResult {
  outcome: SignInOutcome;
  /** Connected, but ShipStation did not confirm it will tell us when orders ship. */
  trackingUnconfirmed: boolean;
}

/** One title and one sentence per ending. Each failure says what is still true of the store. */
export const SIGN_IN_COPY: Record<SignInOutcome, { title: string; text: string }> = {
  connected: { title: 'ShipStation connected', text: 'You’re signed in, and ShipStation answered.' },
  declined: {
    title: 'ShipStation wasn’t connected',
    text: 'You chose not to approve RebelShops. Nothing was changed.',
  },
  expired: {
    title: 'That sign-in ran out',
    text: 'It took too long, or was opened twice. Nothing was changed, so start again.',
  },
  unusable: {
    title: 'That ShipStation account couldn’t be read',
    text: 'You signed in, but ShipStation wouldn’t show us the account. Nothing was changed. Try someone who can see the whole account, or use an API key.',
  },
  failed: {
    title: 'ShipStation didn’t finish signing you in',
    text: 'Nothing was changed. Try again in a moment, or use an API key.',
  },
};

/** Over the server's reason when ShipStation's page never opened. */
export const SIGN_IN_NOT_STARTED = 'We couldn’t start the sign-in';

/** Distinct copy per way a key can fail. Every outcome looking the same was the audit's main complaint. */
export const KEY_FAILURE_TITLES: Record<string, string> = {
  invalid_key: 'ShipStation rejected that key',
  forbidden: 'That key can’t read your catalog',
  rate_limited: 'ShipStation is rate-limiting us',
  network_error: 'We couldn’t reach ShipStation',
  blocked_upstream: 'Something blocked the connection',
  timeout: 'ShipStation didn’t answer in time',
  unexpected: 'ShipStation returned something unexpected',
  malformed: 'That doesn’t look like a ShipStation key',
};

/**
 * Whether a key failed because ShipStation was never reached, which says nothing about the key.
 *
 * @param status - A key of {@link KEY_FAILURE_TITLES}.
 * @returns `true` for a problem between us and ShipStation.
 */
export function neverReached(status: string): boolean {
  return ['network_error', 'timeout', 'blocked_upstream'].includes(status);
}

/**
 * Read how a sign-in ended out of the address it returned to.
 *
 * @param search - `window.location.search`.
 * @returns The result, or null when this page was not reached from a sign-in.
 */
export function readSignInResult(search: string): SignInResult | null {
  const params = new URLSearchParams(search);
  const outcome = params.get('shipstation');
  if (!outcome || !Object.hasOwn(SIGN_IN_COPY, outcome)) return null;
  return {
    outcome: outcome as SignInOutcome,
    trackingUnconfirmed: params.get('tracking') === 'unconfirmed',
  };
}
