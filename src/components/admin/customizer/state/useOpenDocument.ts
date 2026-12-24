'use client';

/**
 * Which page the customizer has open.
 *
 * The address bar decides (`?page=about`), so an Edit link, the page switcher and the browser's back
 * button all take the same path: save what is open, load what was asked for, and only then swap. If
 * the save fails, the merchant stays where their unsaved work is.
 */

import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { notifications } from '@mantine/notifications';

import { loadDocument, type LoadedDocument } from './documents';

/**
 * The customizer's address for a page.
 * @param slug - A custom page, or null for the home page
 * @returns A relative URL
 */
export const designUrl = (slug: string | null): string =>
  slug ? `/admin/design?page=${encodeURIComponent(slug)}` : '/admin/design';

export interface OpenDocument {
  /** True until the first page has loaded. */
  booting: boolean;
  /** Why nothing could be loaded at all. */
  bootError: string | null;
  /** True while one page is being swapped for another. Editing must be blocked. */
  opening: boolean;
  /**
   * Open another page.
   * @param slug - A custom page, or null for the home page
   */
  goTo: (slug: string | null) => void;
}

/**
 * Keep the open document in step with the address.
 * @param flush - Saves outstanding edits; resolves false when it could not
 * @param onLoaded - Receives each document as it opens. Must be stable.
 * @returns {@link OpenDocument}
 */
export function useOpenDocument(
  flush: () => Promise<boolean>,
  onLoaded: (loaded: LoadedDocument) => void,
): OpenDocument {
  const requested = useSearchParams().get('page') || null;
  const [booting, setBooting] = React.useState(true);
  const [bootError, setBootError] = React.useState<string | null>(null);
  const [opening, setOpening] = React.useState(false);
  /** The page on screen; undefined before there is one. */
  const open = React.useRef<string | null | undefined>(undefined);

  React.useEffect(() => {
    if (requested === open.current) {
      setOpening(false);
      return undefined;
    }

    let cancelled = false;
    setOpening(true);

    /** Put the address back to what is actually open, or to the home page when nothing is. */
    const stay = (): void => {
      window.history.replaceState(null, '', designUrl(open.current ?? null));
    };

    void (async () => {
      const safe = await flush();
      if (cancelled) return;
      if (!safe) return stay();

      try {
        const loaded = await loadDocument(requested);
        if (cancelled) return;
        open.current = requested;
        onLoaded(loaded);
        setBooting(false);
        setOpening(false);
      } catch (error) {
        if (cancelled) return;
        const reason = error instanceof Error ? error.message : 'It could not be loaded.';
        if (requested === null && open.current === undefined) {
          setBootError(reason);
          setBooting(false);
          return;
        }
        notifications.show({ color: 'red', title: 'Could not open that page', message: reason });
        stay();
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [requested, flush, onLoaded]);

  const goTo = React.useCallback((slug: string | null): void => {
    window.history.pushState(null, '', designUrl(slug));
  }, []);

  return { booting, bootError, opening, goTo };
}
