import { act, renderHook } from '@testing-library/react';

import { DEFAULT_SOCIAL_PREVIEW, type SocialPreviewSettings } from '@/lib/social-preview/settings';

import { useCardRender } from '../useCardRender';

/** A request in flight, answered by the test. */
interface Pending {
  headline: string;
  signal: AbortSignal;
  answer: (response: Partial<Response>) => Promise<void>;
  fail: () => Promise<void>;
}

const DELAY = 500;
let pending: Pending[];
let fetchImpl: typeof fetch;
const createObjectURL = jest.fn();
const revokeObjectURL = jest.fn();

beforeEach(() => {
  jest.useFakeTimers();
  pending = [];
  createObjectURL.mockReset().mockImplementation(() => `blob:${createObjectURL.mock.calls.length}`);
  revokeObjectURL.mockReset();
  Object.assign(URL, { createObjectURL, revokeObjectURL });
  fetchImpl = ((_url: string, init: RequestInit) =>
    new Promise((resolve, reject) => {
      pending.push({
        headline: JSON.parse(String(init.body)).headline,
        signal: init.signal as AbortSignal,
        answer: (response) => act(async () => resolve(response as Response)),
        fail: () => act(async () => reject(new TypeError('offline'))),
      });
    })) as unknown as typeof fetch;
});
afterEach(() => {
  jest.useRealTimers();
});

const card = { ok: true, status: 200, blob: async () => new Blob(['card']) };
const refused = (status: number, body: unknown) => ({ ok: false, status, json: async () => body });
const wait = (ms: number) => act(async () => void jest.advanceTimersByTime(ms));

const mount = () => {
  const view = renderHook(
    (settings: SocialPreviewSettings) => useCardRender(settings, { fetchImpl, delayMs: DELAY }),
    { initialProps: DEFAULT_SOCIAL_PREVIEW },
  );
  return {
    ...view,
    edit: (over: Partial<SocialPreviewSettings>) =>
      view.rerender({ ...DEFAULT_SOCIAL_PREVIEW, ...over }),
  };
};

/** A hook with its first card on screen. */
const drawn = async () => {
  const view = mount();
  await wait(0);
  await pending[0].answer(card);
  return view;
};

it('draws the first card at once', async () => {
  const { result } = mount();
  expect(result.current).toMatchObject({ status: 'drawing', url: null });
  await wait(0);
  expect(pending).toHaveLength(1);
  await pending[0].answer(card);
  expect(result.current).toMatchObject({ status: 'ready', url: 'blob:1' });
});

it('keeps the last card, and asks for nothing, until there is artwork', async () => {
  const { result, edit } = await drawn();
  edit({ source: 'uploaded' });
  await wait(DELAY);
  expect(pending).toHaveLength(1);
  expect(result.current).toMatchObject({ status: 'waiting', url: 'blob:1' });
  edit({ source: 'uploaded', uploadedImage: '/a.png' });
  await wait(DELAY);
  expect(pending).toHaveLength(2);
});

it('waits for the typing to stop, then draws once', async () => {
  const { edit } = await drawn();
  for (const headline of ['T', 'To', 'Tools']) {
    edit({ headline });
    await wait(DELAY - 1);
  }
  expect(pending).toHaveLength(1);
  await wait(1);
  expect(pending.map(({ headline }) => headline)).toEqual(['', 'Tools']);
});

it('drops a request that a newer edit replaced, and never shows its card', async () => {
  const { result, edit } = await drawn();
  edit({ headline: 'Old' });
  await wait(DELAY);
  edit({ headline: 'New' });
  expect(pending[1].signal.aborted).toBe(true);
  await pending[1].answer(card);
  expect(result.current).toMatchObject({ status: 'drawing', url: 'blob:1' });

  await wait(DELAY);
  await pending[2].answer(card);
  expect(result.current).toMatchObject({ status: 'ready', url: 'blob:2' });
});

it('keeps the last card while the next one loads, then frees it', async () => {
  const { result, edit, unmount } = await drawn();
  edit({ headline: 'Tools' });
  await wait(DELAY);
  expect(result.current).toMatchObject({ status: 'drawing', url: 'blob:1' });
  expect(revokeObjectURL).not.toHaveBeenCalled();

  await pending[1].answer(card);
  expect(revokeObjectURL.mock.calls).toEqual([['blob:1']]);
  unmount();
  expect(revokeObjectURL.mock.calls).toEqual([['blob:1'], ['blob:2']]);
});

it('does not redraw for words that are not on the card, or for an edit that was undone', async () => {
  const { result, edit } = await drawn();
  edit({ shareTitle: 'New title' });
  await wait(DELAY);
  edit({ headline: 'Tools' });
  edit({});
  await wait(DELAY);
  expect(pending).toHaveLength(1);
  expect(result.current.status).toBe('ready');
});

it('keeps the last card when one is refused, says why, and tries again when asked', async () => {
  const { result, edit } = await drawn();
  edit({ headline: 'Tools' });
  await wait(DELAY);
  await pending[1].answer(refused(422, { success: false, error: 'That picture is gone.' }));
  expect(result.current).toMatchObject({
    status: 'failed',
    url: 'blob:1',
    error: 'That picture is gone.',
  });

  act(() => result.current.retry());
  expect(result.current).toMatchObject({ status: 'drawing', error: null });
  await wait(DELAY);
  await pending[2].answer(card);
  expect(result.current).toMatchObject({ status: 'ready', url: 'blob:2' });
});

it('explains the rate limit and a lost connection in its own words', async () => {
  const limited = mount();
  await wait(0);
  await pending[0].answer(refused(429, { error: 'RATE_LIMITED' }));
  expect(limited.result.current.error).toMatch(/Wait a minute/);

  const offline = mount();
  await wait(0);
  await pending[1].fail();
  expect(offline.result.current.error).toMatch(/Check your connection/);
});
