'use client';

/**
 * A select that chooses a surface.
 *
 * An ordinary dropdown plus the two things its options cannot say: what the choice looks like, and
 * that a surface nobody has given a colour yet falls back to the standard one.
 */

import * as React from 'react';

import {
  surfaceGround,
  surfaceTokens,
  type GroundId,
  type ResolvedTheme,
  type SettingField,
} from '@/lib/storefront-theme';

import { SelectControl, asText } from './BasicControls';
import { useWorkingTheme } from './ThemeContext';
import type { SettingControlProps } from './types';
import styles from './choices.module.css';

/** What each merchant-defined surface is called in the editor. */
export const SURFACE_NAMES = { one: 'Surface one', two: 'Surface two' } as const;

/** Stored values that name a ground; anything else means "as designed" and has no one colour. */
const GROUND_OF: Record<string, GroundId> = {
  page: 'page',
  surface: 'page',
  sunken: 'page',
  card: 'card',
  brand: 'brand',
  one: 'one',
  two: 'two',
};

/**
 * Whether a select chooses between surfaces.
 * @param field - The field descriptor
 * @returns True when it offers the merchant's own two surfaces
 */
export function isSurfaceField(field: SettingField): boolean {
  if (field.type !== 'select') return false;
  const values = new Set((field.options ?? []).map((option) => option.value));
  return values.has('card') && values.has('one') && values.has('two');
}

/**
 * Whether a stored choice names a surface that has no colour yet.
 * @param theme - The working theme
 * @param value - The stored choice
 * @returns The surface's id, or null when the choice can be painted
 */
export function missingSurface(theme: ResolvedTheme, value: string): 'one' | 'two' | null {
  return (value === 'one' || value === 'two') && !surfaceGround(theme, value) ? value : null;
}

/**
 * The colours a choice paints with.
 * @param theme - The working theme
 * @param value - The stored choice
 * @returns Ground and ink, or null when the choice has no colour of its own
 */
function paint(theme: ResolvedTheme, value: string): { ground: string; ink: string } | null {
  const id = GROUND_OF[value];
  const tokens = id ? surfaceTokens(theme, id) : null;
  if (!tokens || !id) return null;
  if (value === 'sunken') return { ground: tokens.surfaceSunken, ink: tokens.text };
  // A card without its own ink shares the page's tokens, so its ground is asked for by name.
  return { ground: surfaceGround(theme, id) ?? tokens.surface, ink: tokens.text };
}

/**
 * A surface dropdown with a sample of the chosen colour.
 * @param props - {@link SettingControlProps}
 * @returns The select, its sample, and a note when the choice has no colour yet
 */
export function SurfaceSelect(props: SettingControlProps): React.ReactElement {
  const working = useWorkingTheme();
  if (!working) return <SelectControl {...props} />;

  const { theme, onOpenSurfaces } = working;
  const value = asText(props.value, props.field.default);
  const missing = missingSurface(theme, value);
  const colors = paint(theme, value);
  const field: SettingField = {
    ...props.field,
    options: props.field.options?.map((option) =>
      missingSurface(theme, option.value)
        ? { ...option, label: `${option.label} (not set up yet)` }
        : option,
    ),
  };

  return (
    <div className={styles.surfaceRow}>
      <SelectControl
        {...props}
        field={field}
        notice={
          <>
            {missing ? (
              <p className={styles.note} role="status">
                {SURFACE_NAMES[missing]} has no colour yet, so your shop uses its standard colour
                here.{' '}
                {onOpenSurfaces ? (
                  <button type="button" className={styles.noteAction} onClick={onOpenSurfaces}>
                    Set up {SURFACE_NAMES[missing]}
                  </button>
                ) : null}
              </p>
            ) : null}
            {props.notice}
          </>
        }
      />
      <span
        className={styles.surfaceChip}
        data-empty={colors ? undefined : 'true'}
        style={
          (colors ? { '--_ground': colors.ground, '--_ink': colors.ink } : {}) as React.CSSProperties
        }
        aria-hidden="true"
      >
        {colors ? 'Aa' : null}
      </span>
    </div>
  );
}
