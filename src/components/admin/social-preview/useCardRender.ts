'use client';

/** Keeping a drawn card in step with the form. */

import { useCallback, useEffect, useRef, useState } from 'react';

import type { SocialPreviewSettings } from '@/lib/social-preview/settings';

import { cardRequest } from './logic';

const RENDER_URL = '/api/admin/social-preview/render';
const COULD_NOT_DRAW = 'The card could not be drawn.';

export interface CardRender {
  /** The last card drawn. It stays while the next one loads, and when that one fails. */
  url: string | null;
  /** `waiting` for artwork, which only the merchant can supply. */
  status: 'waiting' | 'drawing' | 'ready' | 'failed';
  /** Why the latest card failed. */
  error: string | null;
  retry: () => void;
}

export interface CardRenderOptions {
  /** Replaces `fetch` in tests. Must keep its identity between renders. */
  fetchImpl?: typeof fetch;
  /** How long the form must be still before a card is drawn. */
  delayMs?: number;
}

/**
 * Say why a card was refused.
 *
 * @param response - A response that was not a card.
 * @returns A sentence for the merchant.
 */
async function reasonFor(response: Response): Promise<string> {
  if (response.status === 429) {
    return 'That was a lot of previews in a short time. Wait a minute, then try again.';
  }
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === 'string' && body.error ? body.error : COULD_NOT_DRAW;
}

/**
 * Draw the card for the current settings, once the form has been still for a moment.
 *
 * @param settings - The form's settings, saved or not.
 * @param options - {@link CardRenderOptions}
 * @returns The card to show and how the latest one is going.
 */
export function useCardRender(
  settings: SocialPreviewSettings,
  { fetchImpl = fetch, delayMs = 500 }: CardRenderOptions = {},
): CardRender {
  const request = cardRequest(settings);
  const [card, setCard] = useState<{ request: string; url: string } | null>(null);
  const [failure, setFailure] = useState<{ request: string; message: string } | null>(null);
  /** The first card is wanted at once. Only edits are worth waiting out. */
  const started = useRef(false);

  const drawn = request !== null && card?.request === request;
  const failed = !drawn && request !== null && failure?.request === request;

  useEffect(() => {
    if (request === null || drawn || failed) return undefined;
    const controller = new AbortController();
    const { signal } = controller;

    const draw = async (): Promise<void> => {
      started.current = true;
      try {
        const response = await fetchImpl(RENDER_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: request,
          signal,
        });
        const message = response.ok ? null : await reasonFor(response);
        const image = response.ok ? await response.blob() : null;
        if (signal.aborted) return;
        if (image) setCard({ request, url: URL.createObjectURL(image) });
        else setFailure({ request, message: message ?? COULD_NOT_DRAW });
      } catch {
        if (signal.aborted) return;
        setFailure({ request, message: `${COULD_NOT_DRAW} Check your connection and try again.` });
      }
    };

    const timer = setTimeout(() => void draw(), started.current ? delayMs : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [request, drawn, failed, fetchImpl, delayMs]);

  const url = card?.url ?? null;
  useEffect(() => {
    if (!url) return undefined;
    return () => URL.revokeObjectURL(url);
  }, [url]);

  const retry = useCallback(() => setFailure(null), []);

  return {
    url,
    status: request === null ? 'waiting' : drawn ? 'ready' : failed ? 'failed' : 'drawing',
    error: failed ? (failure?.message ?? null) : null,
    retry,
  };
}
