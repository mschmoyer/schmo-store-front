/**
 * @jest-environment node
 */

/** Which switches redraw the shared pages. The switch itself is mocked: it is one row for everybody. */

import { NextRequest } from 'next/server';

jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }));
jest.mock('../../../../../lib/auth/platform-admin', () => ({
  requirePlatformAdmin: jest.fn(async () => ({ userId: 'operator' })),
  platformErrorResponse: jest.fn((error: unknown) => {
    throw error;
  }),
}));
jest.mock('../../../../../lib/shipstation/oauth', () => ({ confirmSignInApproved: jest.fn(), SignInNotApprovedError: Error }));
jest.mock('../../../../../lib/platform/flags', () => ({
  ...jest.requireActual<object>('../../../../../lib/platform/flags'),
  setFlag: jest.fn(),
  listFlags: jest.fn(async () => []),
}));

import { revalidatePath } from 'next/cache';
import { setFlag } from '@/lib/platform/flags';
import { PATCH } from '../route';

const flip = (key: string) =>
  PATCH(
    new NextRequest('http://localhost/api/platform/flags', {
      method: 'PATCH',
      body: JSON.stringify({ key, enabled: true }),
    })
  );

beforeEach(() => {
  jest.clearAllMocks();
});

it.each(['mcp_everyone', 'mcp_operators'])('redraws the footer and the sitemap once %s is saved', async (key) => {
  expect((await flip(key)).status).toBe(200);
  expect(jest.mocked(revalidatePath).mock.calls).toEqual([['/', 'layout'], ['/sitemap.xml']]);
  expect(jest.mocked(setFlag).mock.invocationCallOrder[0]).toBeLessThan(
    jest.mocked(revalidatePath).mock.invocationCallOrder[0]
  );
});

it('leaves them alone for any other switch', async () => {
  expect((await flip('shipstation_sign_in')).status).toBe(200);
  expect(revalidatePath).not.toHaveBeenCalled();
});

it('does not report a saved switch as failed when the redraw fails', async () => {
  const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  jest.mocked(revalidatePath).mockImplementationOnce(() => {
    throw new Error('no cache here');
  });
  const response = await flip('mcp_everyone');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ success: true });
  logged.mockRestore();
});
