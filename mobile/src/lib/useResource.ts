import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';

/** Last answers, so going back to a screen shows it at once and refreshes behind it. */
const cache = new Map<string, unknown>();

/** Forget every answer, when someone signs out. */
export function clearCache(): void {
  cache.clear();
}

/** A screen's data. */
export interface Resource<T> {
  data: T | undefined;
  /** Why the last read failed. `data` may still hold the answer before it. */
  error: string | null;
  loading: boolean;
  reload: () => Promise<void>;
  /** Show a change now, before the server has confirmed it. */
  set: (data: T) => void;
}

/**
 * Read something from the server and keep it fresh.
 *
 * @param key - What it is, store included. A new key reads again.
 * @param read - Fetches it.
 * @param refresh - Changes when the app has reason to think everything is out of date.
 * @returns The data and how the last read went.
 */
export function useResource<T>(key: string, read: () => Promise<T>, refresh = 0): Resource<T> {
  const [, redraw] = useState(0);
  const state = useRef({ key: '', error: null as string | null, loading: true });
  const reader = useRef(read);
  reader.current = read;
  const latest = useRef(0);

  // Reset while rendering, so one store's error never shows for a frame over another's screen.
  if (state.current.key !== key) state.current = { key, error: null, loading: true };

  const reload = useCallback(async () => {
    const turn = ++latest.current;
    let error: string | null = null;
    try {
      const data = await reader.current();
      if (turn === latest.current) cache.set(key, data);
    } catch (caught) {
      error = caught instanceof ApiError ? caught.message : 'Something went wrong. Try again.';
    }
    // An older answer landing late must not replace a newer one.
    if (turn !== latest.current) return;
    state.current = { key, error, loading: false };
    redraw((n) => n + 1);
  }, [key]);

  useEffect(() => {
    void reload();
    return () => {
      latest.current++;
    };
  }, [reload, refresh]);

  return {
    data: cache.get(key) as T | undefined,
    error: state.current.error,
    loading: state.current.loading,
    reload,
    set: useCallback(
      (data: T) => {
        cache.set(key, data);
        redraw((n) => n + 1);
      },
      [key]
    ),
  };
}
