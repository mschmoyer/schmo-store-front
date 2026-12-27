/**
 * @jest-environment node
 */

/** Connect accounts when requests and events overlap. Real Postgres; Stripe is replaced at its client. */

jest.mock('../../stripe/client', () => ({
  ...(jest.requireActual('../../stripe/client') as object),
  getStripe: jest.fn(),
  isStripeConfigured: () => true,
}));
jest.mock('../auth', () => ({ requireMerchant: jest.fn() }));

import { randomUUID } from 'node:crypto';
import type Stripe from 'stripe';
import { POST as onboard } from '@/app/api/connect/onboard/route';
import { handleAccountUpdated } from '@/app/api/webhooks/stripe/route';
import { newMerchant, prepareSessions, removeMerchants, requestAs } from '@/lib/auth/test-support/merchant';
import { db, getPool } from '@/lib/database/connection';
import { getStripe } from '@/lib/stripe/client';
import { requireMerchant } from '../auth';
import { getPaymentAccountForStore } from '../payment-accounts';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const account = (id: string, on: boolean) =>
  ({ id, charges_enabled: on, payouts_enabled: on, details_submitted: on, country: 'US', default_currency: 'usd' }) as Stripe.Account;

const created: string[] = [];
let retrieve: (id: string) => Promise<Stripe.Account>;

beforeAll(() => {
  prepareSessions();
  (getStripe as unknown as ReturnType<typeof jest.fn>).mockReturnValue({
    accounts: {
      create: async () => {
        await pause(100);
        created.push(`acct_${randomUUID()}`);
        return { id: created.at(-1), country: 'US' };
      },
      retrieve: (id: string) => retrieve(id),
    },
    accountLinks: { create: async () => ({ url: 'https://stripe.test', expires_at: 1 }) },
  });
});
beforeEach(() => {
  retrieve = async (id) => account(id, true);
});
afterAll(async () => {
  await removeMerchants();
  await getPool().end();
});

/** A store connected to an account, not yet able to take payments. */
async function connected() {
  const { storeId } = await newMerchant();
  const id = `acct_${randomUUID()}`;
  await db.query('INSERT INTO payment_accounts (store_id, stripe_account_id) VALUES ($1, $2)', [storeId, id]);
  return { storeId, id };
}
const event = (payload: Stripe.Account) => ({ data: { object: payload } }) as unknown as Stripe.Event;

it('makes one Stripe account however many times Connect is clicked', async () => {
  const merchant = await newMerchant();
  (requireMerchant as unknown as ReturnType<typeof jest.fn>).mockResolvedValue({
    ok: true,
    merchant: { ...merchant, storeName: 'T', storeSlug: 't', email: 'a@example.test' },
  });
  const clicks = await Promise.all(
    Array.from({ length: 4 }, () => onboard(requestAs('POST', '/api/connect/onboard', merchant.cookie, {})))
  );
  expect(clicks.map((response) => response.status)).toEqual([200, 200, 200, 200]);
  expect(created).toHaveLength(1);
  expect((await getPaymentAccountForStore(merchant.storeId))?.stripeAccountId).toBe(created[0]);
});

it('is not switched back off by an event that arrives late', async () => {
  const { storeId, id } = await connected();
  await handleAccountUpdated(event(account(id, true)));
  await handleAccountUpdated(event(account(id, false)));
  expect(await getPaymentAccountForStore(storeId)).toMatchObject({ chargesEnabled: true, onboardingStatus: 'complete' });
});

it('ends on the newer answer when a slow refresh overlaps a quick one', async () => {
  const { storeId, id } = await connected();
  let asked = 0;
  retrieve = async () => {
    const first = asked++ === 0;
    if (first) await pause(200);
    return account(id, !first);
  };
  const slow = handleAccountUpdated(event(account(id, false)));
  await pause(50);
  await Promise.all([slow, handleAccountUpdated(event(account(id, true)))]);
  expect((await getPaymentAccountForStore(storeId))?.chargesEnabled).toBe(true);
});

it('ignores an account no store uses', async () => {
  await expect(handleAccountUpdated(event(account('acct_nobody', true)))).resolves.toBeUndefined();
});
