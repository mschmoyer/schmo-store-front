'use client';

/** Loading what the editor starts from. */

import { useCallback, useEffect, useState } from 'react';

import type { SocialPreviewData } from './types';

export const SETTINGS_URL = '/api/admin/social-preview';

export interface SocialPreviewLoad {
  data: SocialPreviewData | null;
  failed: boolean;
  reload: () => void;
}

/**
 * Load the store's link preview settings and what the editor needs around them.
 *
 * @param fetchImpl - Replaces `fetch` in tests.
 * @returns The data once it is here, and whether loading failed.
 */
export function useSocialPreviewData(fetchImpl: typeof fetch = fetch): SocialPreviewLoad {
  const [data, setData] = useState<SocialPreviewData | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const response = await fetchImpl(SETTINGS_URL, { cache: 'no-store' });
        const body = (await response.json()) as { success?: boolean } & SocialPreviewData;
        if (!current) return;
        if (response.ok && body.success) setData(body);
        else setFailed(true);
      } catch {
        if (current) setFailed(true);
      }
    })();
    return () => {
      current = false;
    };
  }, [fetchImpl, attempt]);

  const reload = useCallback(() => {
    setFailed(false);
    setAttempt((count) => count + 1);
  }, []);

  return { data, failed, reload };
}
