/** The grace period: who is on the clock, who may subscribe again, and what the merchant is told. */

import {
  BILLING_GRACE_DAYS,
  canStartNewSubscription,
  describeLapse,
  isLapsedStatus,
} from '../grace';

const DAY = 24 * 60 * 60 * 1000;
const LAPSED = new Date('2026-06-01T00:00:00Z');

describe('grace period', () => {
  it.each(['past_due', 'unpaid', 'paused', 'canceled'])('starts the clock for %s', (status) => {
    expect(isLapsedStatus(status)).toBe(true);
  });

  it.each(['active', 'trialing', 'incomplete', 'incomplete_expired'])('does not for %s', (status) => {
    expect(isLapsedStatus(status)).toBe(false);
  });

  it.each(['active', 'trialing', 'past_due', 'unpaid', 'paused'])(
    'refuses a new subscription beside one that is %s',
    (status) => expect(canStartNewSubscription(status)).toBe(false)
  );

  it('says nothing in good standing', () => {
    expect(describeLapse(null)).toBeNull();
  });

  it('goes offline at the end of the last day, not before', () => {
    const end = LAPSED.getTime() + BILLING_GRACE_DAYS * DAY;
    expect(describeLapse(LAPSED, new Date(end - 1))).toEqual({
      offlineAt: new Date(end).toISOString(),
      offline: false,
    });
    expect(describeLapse(LAPSED, new Date(end))?.offline).toBe(true);
  });
});
