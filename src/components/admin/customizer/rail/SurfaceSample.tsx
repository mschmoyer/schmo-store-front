'use client';

/**
 * A few lines drawn on a surface, in the colours the shop will really use.
 *
 * The tokens come straight from `surfaceTokens`, so when the engine lifts a colour the merchant
 * sees it lifted here, not the colour they typed.
 */

import * as React from 'react';

import { fontStack, surfaceTokens, type FontId, type ResolvedTheme } from '@/lib/storefront-theme';

import type { EditableSurface } from './themeSchema';
import styles from './surfaces.module.css';

export interface SurfaceSampleProps {
  theme: ResolvedTheme;
  id: EditableSurface;
  /** Says which surface this is, for a screen reader. */
  name: string;
  /** Brings the storefront's font variables into scope. */
  fontScopeClassName?: string;
}

/**
 * Draw one surface.
 * @param props - {@link SurfaceSampleProps}
 * @returns The sample, or null for a surface with no colour yet
 */
export function SurfaceSample({
  theme,
  id,
  name,
  fontScopeClassName,
}: SurfaceSampleProps): React.ReactElement | null {
  const tokens = surfaceTokens(theme, id);
  if (!tokens) return null;
  const { headingFont, bodyFont, accentFont } = theme.typography;
  const accent: FontId = !accentFont || accentFont === 'body' ? bodyFont : accentFont;

  return (
    <div
      role="img"
      aria-label={`Sample of ${name}`}
      className={`${styles.sample} ${fontScopeClassName ?? ''}`}
      style={
        {
          // Without its own ink a card shares the page's tokens, so its ground is asked for by name.
          '--_ground': id === 'card' ? theme.brand.surfaceRaised : tokens.surface,
          '--_text': tokens.text,
          '--_muted': tokens.textMuted,
          '--_link': tokens.brandInk,
          '--_note': tokens.noteInk ?? tokens.brandInk,
          '--_fill': tokens.brand,
          '--_on-fill': tokens.onBrand,
          '--_line': tokens.border,
          '--_heading': fontStack(headingFont),
          '--_body': fontStack(bodyFont),
          '--_accent': fontStack(accent),
        } as React.CSSProperties
      }
    >
      <span className={styles.sampleHeading}>A heading here</span>
      <span className={styles.sampleNote}>A tagline in your accent font</span>
      <span className={styles.sampleMuted}>Quieter text, for details and captions.</span>
      <span className={styles.sampleRow}>
        <span className={styles.sampleButton}>Button</span>
        <span className={styles.sampleLink}>A link</span>
      </span>
    </div>
  );
}
