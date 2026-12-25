import { act, renderHook } from '@testing-library/react';

import { DEFAULT_SOCIAL_PREVIEW, type SocialPreviewSettings } from '@/lib/social-preview/settings';

import { useSettingsForm } from '../useSettingsForm';

const stored: SocialPreviewSettings = { ...DEFAULT_SOCIAL_PREVIEW, headline: 'Tools' };

const mount = (status = 200, body?: unknown) => {
  const fetchImpl = jest.fn(async (_url: string, init: RequestInit) => ({
    ok: status < 300,
    status,
    json: async () => body ?? { success: true, settings: JSON.parse(String(init.body)) },
  }));
  return {
    ...renderHook(() => useSettingsForm(stored, fetchImpl as unknown as typeof fetch)),
    fetchImpl,
  };
};

it('is dirty only while something differs from what is stored', () => {
  const { result } = mount();
  expect(result.current.dirty).toBe(false);
  act(() => result.current.change({ headline: 'Paint' }));
  expect(result.current.dirty).toBe(true);
  act(() => result.current.change({ headline: 'Tools' }));
  expect(result.current.dirty).toBe(false);
});

it('resets the form without saving', () => {
  const { result, fetchImpl } = mount();
  act(() => result.current.reset());
  expect(result.current.settings).toEqual(DEFAULT_SOCIAL_PREVIEW);
  expect(result.current).toMatchObject({ dirty: true, automatic: true });
  expect(fetchImpl).not.toHaveBeenCalled();
});

it('saves, says so, and stops saying so at the next edit', async () => {
  const { result } = mount();
  act(() => result.current.change({ headline: 'Paint' }));
  await act(async () => expect(await result.current.save()).toBe(true));
  expect(result.current).toMatchObject({ dirty: false, justSaved: true });
  act(() => result.current.change({ headline: 'Paints' }));
  expect(result.current).toMatchObject({ dirty: true, justSaved: false });
});

it('keeps an edit made while the save was in flight', async () => {
  const { result } = mount();
  act(() => result.current.change({ headline: 'Paint' }));
  await act(async () => {
    const saving = result.current.save();
    result.current.change({ headline: 'Paints' });
    await saving;
  });
  expect(result.current.settings.headline).toBe('Paints');
  expect(result.current.dirty).toBe(true);
});

it('keeps the edits and marks the field when a save is refused', async () => {
  const { result } = mount(422, {
    success: false,
    error: 'One setting needs a change.',
    fields: { headline: 'Too long.' },
  });
  act(() => result.current.change({ headline: 'Paint' }));
  await act(async () => expect(await result.current.save()).toBe(false));
  expect(result.current).toMatchObject({
    dirty: true,
    justSaved: false,
    error: 'One setting needs a change.',
    fieldErrors: { headline: 'Too long.' },
  });
  act(() => result.current.change({ headline: 'Pain' }));
  expect(result.current.fieldErrors.headline).toBeUndefined();
});

it('does not claim a save when the answer has no settings in it', async () => {
  const { result } = mount(200, {});
  act(() => result.current.change({ headline: 'Paint' }));
  await act(async () => expect(await result.current.save()).toBe(false));
  expect(result.current).toMatchObject({ dirty: true, justSaved: false });
  expect(result.current.error).toMatch(/not saved/);
});
