import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api';
import type { Resource } from './useResource';

/** A list read a page at a time. */
export interface Pages<Page> extends Resource<Page[]> {
  /** Load the next page, if there is one and it is not already on its way. */
  more: () => void;
  loadingMore: boolean;
}

/**
 * Read a long list as it is scrolled.
 *
 * @param key - Which list: store, filter and search. A new key starts again.
 * @param read - Fetches one page, counting from 1.
 * @param hasNext - Whether another follows it.
 * @param refresh - Changes when everything may be out of date.
 * @returns The pages so far.
 */
export function usePages<Page>(
  key: string,
  read: (page: number) => Promise<Page>,
  hasNext: (page: Page) => boolean,
  refresh: number
): Pages<Page> {
  const [state, setState] = useState<{ key: string; pages?: Page[]; error: string | null; loading: boolean }>({ key, error: null, loading: true });
  const turn = useRef(0);
  const busy = useRef(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const reader = useRef(read);
  reader.current = read;

  const reload = useCallback(async () => {
    const mine = ++turn.current;
    busy.current = false;
    setLoadingMore(false);
    try {
      const first = await reader.current(1);
      if (mine === turn.current) setState({ key, pages: [first], error: null, loading: false });
    } catch (caught) {
      const error = caught instanceof ApiError ? caught.message : 'Something went wrong. Try again.';
      if (mine === turn.current) setState((old) => ({ key, pages: old.key === key ? old.pages : undefined, error, loading: false }));
    }
  }, [key]);

  useEffect(() => {
    void reload();
    return () => {
      turn.current++;
    };
  }, [reload, refresh]);

  const pages = state.key === key ? state.pages : undefined;
  const more = (): void => {
    const last = pages?.at(-1);
    if (!pages || !last || busy.current || !hasNext(last)) return;
    busy.current = true;
    setLoadingMore(true);
    const mine = turn.current;
    reader
      .current(pages.length + 1)
      .then((next) => {
        if (mine === turn.current) setState((old) => ({ ...old, pages: [...(old.pages ?? []), next] }));
      })
      // Scrolling again retries.
      .catch(() => undefined)
      .finally(() => {
        if (mine !== turn.current) return;
        busy.current = false;
        setLoadingMore(false);
      });
  };

  return {
    data: pages,
    error: state.key === key ? state.error : null,
    loading: state.key !== key || state.loading,
    reload,
    set: (next) => setState((old) => ({ ...old, pages: next })),
    more,
    loadingMore,
  };
}
