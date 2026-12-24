'use client';

/**
 * Asking before unsaved work is thrown away.
 *
 * `beforeunload` covers closing and reloading. In-app links need catching separately, because the
 * App Router has no navigation guard.
 */

import { useEffect } from 'react';

/**
 * Warn while there is something to lose.
 *
 * @param dirty - Whether there are unsaved changes.
 * @param question - What to ask when an in-app link is followed.
 * @returns Nothing.
 */
export function useUnsavedChangesWarning(dirty: boolean, question: string): void {
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    const intercept = (event: MouseEvent): void => {
      // Another guard on this page has already kept the merchant here.
      if (event.defaultPrevented) return;
      const anchor = (event.target as HTMLElement | null)?.closest?.('a[href]');
      const href = anchor?.getAttribute('href') ?? '';
      if (!href.startsWith('/') || href === window.location.pathname) return;
      if (!window.confirm(question)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', intercept, true);
    return () => {
      window.removeEventListener('beforeunload', warn);
      document.removeEventListener('click', intercept, true);
    };
  }, [dirty, question]);
}
