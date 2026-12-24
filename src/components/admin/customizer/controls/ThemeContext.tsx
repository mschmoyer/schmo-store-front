'use client';

/**
 * The working theme, for controls that have to show it: which surfaces have a colour, and what it is.
 *
 * Section settings store a surface by name, and that name means nothing until the theme gives it a
 * colour. Without this a merchant could pick "Surface one" and see no change and no reason.
 */

import * as React from 'react';

import type { ResolvedTheme } from '@/lib/storefront-theme';

export interface ThemeContextValue {
  theme: ResolvedTheme;
  /** Take the merchant to where surfaces are set up. */
  onOpenSurfaces?: () => void;
}

const ThemeContext = React.createContext<ThemeContextValue | null>(null);

/** Provides the working theme to every control below it. */
export const ThemeProvider = ThemeContext.Provider;

/**
 * Read the working theme.
 * @returns The theme, or null outside the customizer
 */
export function useWorkingTheme(): ThemeContextValue | null {
  return React.useContext(ThemeContext);
}
