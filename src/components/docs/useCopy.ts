'use client';

import * as React from 'react';

/** `selected`: the browser refused, so the text is highlighted for the person to copy themselves. */
export type CopyState = 'idle' | 'copied' | 'selected';

/** How long "Copied" stays up. */
const COPIED_MS = 2500;

/** What to say in each state, on screen or to a screen reader. */
export const COPY_MESSAGES: Record<CopyState, string> = {
  idle: '',
  copied: 'Copied to your clipboard.',
  selected: 'Your browser blocked copying. The text is selected, so press Ctrl+C, or ⌘C on a Mac.',
};

/**
 * Copy text, and still help when the browser refuses.
 *
 * Refusals are ordinary: an embedded browser, a permission turned off, a page served without HTTPS.
 *
 * @param text - What to copy.
 * @param shown - The element that shows that same text, highlighted when copying is refused.
 * @returns Where it got to, and the function to call on a press.
 */
export function useCopy(
  text: string,
  shown: React.RefObject<HTMLElement | null>
): { state: CopyState; copy: () => Promise<void> } {
  const [state, setState] = React.useState<CopyState>('idle');

  React.useEffect(() => {
    if (state !== 'copied') return undefined;
    const timer = setTimeout(() => setState('idle'), COPIED_MS);
    return () => clearTimeout(timer);
  }, [state]);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text);
      setState('copied');
    } catch {
      if (shown.current) window.getSelection()?.selectAllChildren(shown.current);
      // The old way, which some browsers still allow when they refuse the new one.
      setState(document.execCommand?.('copy') ? 'copied' : 'selected');
    }
  };

  return { state, copy };
}
