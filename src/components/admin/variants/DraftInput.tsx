'use client';

/**
 * A text box over a typed value.
 *
 * A number input bound straight to a number cannot hold `19.` on the way to `19.99`. The text is
 * kept as typed, and only text that means a value is passed on.
 */

import React, { useState } from 'react';
import { TextInput } from '@mantine/core';

import { centsToDecimalString, toCents } from '@/lib/billing/money';

/** How one kind of value is written and read. `parse` returns undefined for unfinished text. */
export interface Format<T> {
  format: (value: T) => string;
  parse: (text: string) => T | undefined;
  inputMode: 'decimal' | 'numeric';
}

const MONEY = /^(\d{1,7}(\.\d{0,2})?|\.\d{1,2})$/;

/** A required price. */
export const moneyFormat: Format<number> = {
  format: centsToDecimalString,
  parse: (text) => (MONEY.test(text) && toCents(text) <= 100_000_000 ? toCents(text) : undefined),
  inputMode: 'decimal',
};

/** A price that may be left empty. */
export const optionalMoneyFormat: Format<number | null> = {
  format: (cents) => (cents === null ? '' : centsToDecimalString(cents)),
  parse: (text) => (text === '' ? null : moneyFormat.parse(text)),
  inputMode: 'decimal',
};

/** A count of units. */
export const stockFormat: Format<number> = {
  format: String,
  parse: (text) => (/^\d{1,7}$/.test(text) ? Number(text) : undefined),
  inputMode: 'numeric',
};

/** A weight that may be left empty. */
export const weightFormat: Format<number | null> = {
  format: (weight) => (weight === null ? '' : String(weight)),
  parse: (text) => {
    if (text === '') return null;
    return /^(\d{1,5}(\.\d{0,3})?|\.\d{1,3})$/.test(text) && Number(text) <= 99_999
      ? Number(text)
      : undefined;
  },
  inputMode: 'decimal',
};

/** Props for {@link DraftInput}. */
export interface DraftInputProps<T> {
  label: string;
  value: T;
  kind: Format<T>;
  onCommit: (value: T) => void;
  invalid?: boolean;
  /** A short label to draw above the box. The accessible name stays `label`. */
  visibleLabel?: string;
  /** What is wrong, to say under the box. */
  problem?: string;
  size?: 'xs' | 'md';
  className?: string;
}

/**
 * A compact input for a price, a count or a weight.
 *
 * @param props - {@link DraftInputProps}
 * @returns The input.
 */
export function DraftInput<T>({
  label,
  value,
  kind,
  onCommit,
  invalid = false,
  visibleLabel,
  problem,
  size = 'xs',
  className,
}: DraftInputProps<T>): React.ReactElement {
  const [text, setText] = useState(() => kind.format(value));
  const [seen, setSeen] = useState(value);

  // A change from outside, such as a bulk edit, replaces what is in the box.
  if (!Object.is(seen, value)) {
    setSeen(value);
    if (!Object.is(kind.parse(text), value)) setText(kind.format(value));
  }

  return (
    <TextInput
      size={size}
      className={className}
      label={visibleLabel}
      aria-label={label}
      aria-invalid={invalid || undefined}
      error={problem || invalid || undefined}
      inputMode={kind.inputMode}
      value={text}
      onChange={(event) => {
        const next = event.currentTarget.value.trim();
        setText(next);
        const parsed = kind.parse(next);
        if (parsed !== undefined) onCommit(parsed);
      }}
      onBlur={() => setText(kind.format(value))}
    />
  );
}
