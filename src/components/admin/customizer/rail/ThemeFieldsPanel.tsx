'use client';

/**
 * Renders a list of {@link ThemeFieldDescriptor}s.
 *
 * Structurally identical to the section settings form: look up a control by
 * field type, hand it a value and a change handler. The only additions are the
 * dotted path each field writes to, the numeric coercion a `<select>` needs,
 * and the contrast findings that attach to a specific path.
 */

import * as React from 'react';

import type { ResolvedTheme, SettingField } from '@/lib/storefront-theme';

import { ChoiceTiles } from '../controls/ChoiceTiles';
import { controlFor } from '../controls/registry';
import { isSurfaceField, missingSurface } from '../controls/SurfaceSelect';
import { SegmentedControl } from '../controls/SegmentedControl';
import { ContrastNoticeList } from '../controls/ContrastNotice';
import type { ContrastFinding } from '../contrast/findings';
import { findingsForPath } from '../contrast/findings';
import { getIn } from '../state/reducer';
import type { ThemeFieldDescriptor } from './themeSchema';
import controlStyles from '../controls/controls.module.css';

export interface ThemeFieldsPanelProps {
  fields: ThemeFieldDescriptor[];
  /** The working theme patch. */
  theme: Record<string, unknown>;
  /** The resolved theme, used so a control shows the effective value. */
  resolved: Record<string, unknown>;
  /**
   * Write a value to a dotted theme path.
   * @param path - Dotted path
   * @param value - New value
   */
  onChange: (path: string, value: unknown) => void;
  findings: ContrastFinding[];
  /**
   * Apply a suggested contrast fix.
   * @param fix - The path and value to write
   */
  onApplyFix: (fix: { path: string; value: string | null }) => void;
  disabled?: boolean;
}

/**
 * Offer only surfaces that have a colour. One already chosen stays, or the select would show
 * something the merchant did not pick.
 * @param field - A theme field
 * @param theme - The resolved theme
 * @param current - The stored choice
 * @returns The field, with any surface nobody has set up left out
 */
function usableOptions(field: SettingField, theme: ResolvedTheme, current: unknown): SettingField {
  if (!isSurfaceField(field)) return field;
  return {
    ...field,
    options: field.options?.filter(
      ({ value }) => value === current || !missingSurface(theme, value),
    ),
  };
}

/**
 * A generated theme settings panel.
 * @param props - {@link ThemeFieldsPanelProps}
 * @returns One control per descriptor
 */
export function ThemeFieldsPanel({
  fields,
  theme,
  resolved,
  onChange,
  findings,
  onApplyFix,
  disabled,
}: ThemeFieldsPanelProps): React.ReactElement {
  const full = resolved as unknown as ResolvedTheme;
  const read = (path: string): unknown => getIn(theme, path) ?? getIn(resolved, path);

  return (
    <div className={controlStyles.form}>
      {fields.map((descriptor) => {
        if (descriptor.showWhen && !descriptor.showWhen(read)) return null;

        // Show the merchant the value their shop actually uses: the resolved
        // theme, which already has the preset merged in. A colour the engine
        // derives is the exception: showing it would make "Automatic" look chosen.
        const patched = getIn(theme, descriptor.path);
        const fromPreset = descriptor.derived ? undefined : getIn(resolved, descriptor.path);
        const effective = patched ?? fromPreset;

        const attached = findingsForPath(findings, descriptor.path);

        const field = usableOptions(descriptor.field, full, effective);
        const shared = {
          field,
          value: effective ?? field.default,
          controlId: `theme-${descriptor.path.replace(/\./g, '-')}`,
          disabled,
          automatic: descriptor.automatic?.(full),
          inherited: patched === undefined && Boolean(fromPreset),
          notice:
            attached.length > 0 ? (
              <ContrastNoticeList findings={attached} onApplyFix={onApplyFix} />
            ) : undefined,
          onChange: (value: unknown) =>
            onChange(descriptor.path, descriptor.coerce ? descriptor.coerce(value) : value),
        };

        if (descriptor.drawing) {
          return <ChoiceTiles key={descriptor.path} drawing={descriptor.drawing} {...shared} />;
        }
        // Picked from the full field: with its missing surfaces left out it no longer looks like one.
        const Control =
          descriptor.segmented && field.type === 'select' ? SegmentedControl : controlFor(descriptor.field);
        return <Control key={descriptor.path} {...shared} />;
      })}
    </div>
  );
}
