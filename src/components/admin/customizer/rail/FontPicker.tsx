'use client';

/**
 * Font picker with real previews.
 *
 * Each row is set in the family it offers, using the engine's `fontStack(id)`
 * and each font's own `previewText`. Picking a font is then a decision about
 * what it looks like rather than about a name in a dropdown.
 *
 * The `--st-font-*` custom properties those stacks resolve through belong to the
 * merchant's storefront, so they are confined to the preview elements
 * themselves: `fontScopeClassName` is applied to the sample text and nowhere
 * else. The customizer's own chrome never inherits a merchant token.
 *
 * Folded until asked for: four pickers of seventeen fonts would bury everything under them.
 */

import * as React from 'react';

import {
  FONTS,
  FONTS_BY_CATEGORY,
  fontStack,
  type FontCategory,
  type FontId,
} from '@/lib/storefront-theme';

import styles from '../controls/controls.module.css';

const CATEGORY_LABELS: Record<FontCategory, string> = {
  sans: 'Sans serif',
  serif: 'Serif',
  display: 'Display',
  mono: 'Monospace',
  handwriting: 'Handwriting',
};

const CATEGORY_ORDER: FontCategory[] = ['sans', 'serif', 'display', 'mono', 'handwriting'];

/** Stored by a font that follows the body font. */
const SAME_AS_BODY = 'body';

export interface FontPickerProps {
  label: string;
  help?: string;
  value: FontId | typeof SAME_AS_BODY;
  /** The body font. Given, it adds "Same as body text" to the choices. */
  bodyFont?: FontId;
  /**
   * Report the chosen font.
   * @param id - The chosen font id
   */
  onChange: (id: FontId | typeof SAME_AS_BODY) => void;
  /**
   * Class that brings the storefront `--st-font-*` variables into scope.
   * Applied only to the sample text.
   */
  fontScopeClassName?: string;
  /** Overrides the per-font sample copy — used to preview the merchant's own headline. */
  sampleText?: string;
}

/**
 * A grouped, previewing font picker.
 * @param props - {@link FontPickerProps}
 * @returns A labelled list of font choices
 */
export function FontPicker({
  label,
  help,
  value,
  bodyFont,
  onChange,
  fontScopeClassName,
  sampleText,
}: FontPickerProps): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const id = React.useId();

  /**
   * One font, set in itself.
   * @param font - The family to draw
   * @param name - What to call it
   */
  const face = (font: FontId, name: string): React.ReactElement => (
    <>
      <span className={styles.fontCardTop}>
        <span className={styles.fontCardName}>{name}</span>
      </span>
      <span
        className={`${styles.fontSample} ${fontScopeClassName ?? ''}`}
        style={{ fontFamily: fontStack(font) }}
      >
        {sampleText?.trim() || FONTS[font].previewText}
      </span>
    </>
  );

  const card = (choice: FontId | typeof SAME_AS_BODY, font: FontId, name: string) => (
    <button
      key={choice}
      type="button"
      className={`${styles.fontCard} ${choice === value ? styles.fontCardActive : ''}`}
      aria-pressed={choice === value}
      onClick={() => onChange(choice)}
    >
      {face(font, name)}
    </button>
  );

  const current = value === SAME_AS_BODY ? (bodyFont ?? 'inter') : value;

  return (
    <div className={styles.field}>
      <div className={styles.fieldRow}>
        <span className={styles.label} id={`${id}-label`}>
          {label}
        </span>
        <button
          type="button"
          className={styles.linkButton}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-label={open ? `Close ${label}` : `Change ${label}`}
          onClick={() => setOpen((on) => !on)}
        >
          {open ? 'Done' : 'Change'}
        </button>
      </div>
      {help ? <span className={styles.help}>{help}</span> : null}

      {open ? null : (
        <div className={styles.fontCurrent}>
          {face(current, value === SAME_AS_BODY ? 'Same as body text' : FONTS[current].label)}
        </div>
      )}
      <div
        className={styles.fontList}
        id={`${id}-list`}
        role="group"
        aria-labelledby={`${id}-label`}
        hidden={!open}
      >
        {open ? (
          <>
            {bodyFont ? card(SAME_AS_BODY, bodyFont, 'Same as body text') : null}
            {CATEGORY_ORDER.map((category) => (
              <React.Fragment key={category}>
                <span className={styles.fontCardCategory}>{CATEGORY_LABELS[category]}</span>
                {FONTS_BY_CATEGORY[category].map((font) => card(font.id, font.id, font.label))}
              </React.Fragment>
            ))}
          </>
        ) : null}
      </div>
    </div>
  );
}
