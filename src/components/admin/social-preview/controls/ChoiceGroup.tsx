'use client';

import * as React from 'react';

import { cn } from '@/lib/design/cn';

import styles from './controls.module.css';

/** How one choice is described. */
export interface ChoiceText {
  label: string;
  hint?: string;
  art?: React.ReactNode;
}

export interface ChoiceGroupProps<Value extends string> {
  legend: string;
  /** Every choice, in order. Comes from the settings contract. */
  options: readonly Value[];
  describe: Record<Value, ChoiceText>;
  value: Value;
  onChange: (value: Value) => void;
  /** Tiles have room for a hint and a drawing. A bar is one row of short words. @default 'bar' */
  look?: 'bar' | 'tiles';
  /** Keeps the legend for screen readers only, where the page already makes it plain. */
  hideLegend?: boolean;
  hint?: string;
  error?: string;
}

/**
 * One choice out of a few, all visible at once.
 *
 * Real radio inputs, so the arrow keys and form semantics come from the browser.
 *
 * @param props - {@link ChoiceGroupProps}
 * @returns A labelled radio group.
 */
export function ChoiceGroup<Value extends string>({
  legend,
  options,
  describe,
  value,
  onChange,
  look = 'bar',
  hideLegend = false,
  hint,
  error,
}: ChoiceGroupProps<Value>): React.ReactElement {
  const id = React.useId();
  const message = error ?? hint;

  return (
    <fieldset className={styles.group} aria-describedby={message ? `${id}-message` : undefined}>
      <legend className={hideLegend ? styles.srOnly : styles.legend}>{legend}</legend>
      <div className={look === 'tiles' ? styles.tiles : styles.bar}>
        {options.map((option) => {
          const text = describe[option];
          return (
            <label key={option} className={look === 'tiles' ? styles.tile : styles.segment}>
              <input
                type="radio"
                className={styles.radio}
                name={id}
                value={option}
                checked={option === value}
                aria-describedby={text.hint ? `${id}-${option}` : undefined}
                aria-labelledby={`${id}-${option}-label`}
                onChange={() => onChange(option)}
              />
              {text.art}
              <span id={`${id}-${option}-label`} className={styles.choiceLabel}>
                {text.label}
              </span>
              {text.hint ? (
                <span id={`${id}-${option}`} className={styles.choiceHint}>
                  {text.hint}
                </span>
              ) : null}
            </label>
          );
        })}
      </div>
      {message ? (
        <p id={`${id}-message`} className={cn(styles.message, Boolean(error) && styles.error)}>
          {message}
        </p>
      ) : null}
    </fieldset>
  );
}
