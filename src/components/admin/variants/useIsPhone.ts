'use client';

import { useMediaQuery } from '@mantine/hooks';

/** The width treated as a phone. `variants.module.css` repeats it, as CSS cannot import it. */
export const PHONE_QUERY = '(max-width: 47.99em)';

/**
 * Whether the screen is a phone's.
 *
 * Read on the first render, which is safe only because nothing that calls this is server rendered:
 * the editor draws after a client fetch.
 *
 * @returns True below the breakpoint.
 */
export function useIsPhone(): boolean {
  return useMediaQuery(PHONE_QUERY, false, { getInitialValueInEffect: false }) ?? false;
}
