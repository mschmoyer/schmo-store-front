'use client';

/**
 * A choice shown as small drawings, for looks a word does not describe.
 *
 * Native radio buttons, so the group is one tab stop, the arrow keys move through it and a screen
 * reader says "2 of 6" with nothing wired by hand. The drawings are hidden from it; the words remain.
 */

import * as React from 'react';

import { SelectControl, asText } from './BasicControls';
import type { SettingControlProps } from './types';
import styles from './choices.module.css';

/** What a set of tiles draws. The CSS draws each option from its stored value. */
export type ChoiceDrawing = 'card' | 'decoration' | 'tilt' | 'badge' | 'frame' | 'rule';

/** The options each drawing has been drawn for. */
const DRAWN: Record<ChoiceDrawing, readonly string[]> = {
  card: ['theme', 'flat', 'outline', 'raised', 'paper', 'ticket'],
  decoration: ['none', 'tape', 'pin', 'corners'],
  tilt: ['none', 'slight'],
  badge: ['pill', 'stamp', 'tag'],
  frame: ['none', 'line', 'mat', 'duotone'],
  rule: ['solid', 'dashed', 'dotted'],
};

export interface ChoiceTilesProps extends SettingControlProps {
  drawing: ChoiceDrawing;
}

/**
 * A labelled group of drawn choices.
 * @param props - {@link ChoiceTilesProps}
 * @returns Radio tiles, or an ordinary select when an option has no drawing yet
 */
export function ChoiceTiles({ drawing, ...props }: ChoiceTilesProps): React.ReactElement {
  const { field, value, onChange, controlId, notice, disabled } = props;
  const options = field.options ?? [];
  if (!options.every((option) => DRAWN[drawing].includes(option.value))) {
    return <SelectControl {...props} />;
  }
  const current = asText(value, field.default);

  return (
    <fieldset
      className={styles.tiles}
      disabled={disabled}
      aria-describedby={field.help ? `${controlId}-help` : undefined}
    >
      <legend className={styles.legend}>{field.label}</legend>
      <div className={styles.tileGrid} data-count={options.length}>
        {options.map((option) => (
          <label key={option.value} className={styles.tile}>
            <input
              type="radio"
              className={styles.tileInput}
              name={controlId}
              value={option.value}
              checked={option.value === current}
              onChange={() => onChange(option.value)}
            />
            <span className={styles.tileFace}>
              <span
                className={styles.drawing}
                data-drawing={drawing}
                data-value={option.value}
                aria-hidden="true"
              >
                <span className={styles.mark} />
              </span>
              <span className={styles.tileLabel}>{option.label}</span>
            </span>
          </label>
        ))}
      </div>
      {field.help ? (
        <p className={styles.help} id={`${controlId}-help`}>
          {field.help}
        </p>
      ) : null}
      {notice}
    </fieldset>
  );
}
