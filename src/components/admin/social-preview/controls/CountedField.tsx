'use client';

import * as React from 'react';

import { Input, Textarea } from '@/components/ui';

import styles from './controls.module.css';

export interface CountedFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Most characters the setting holds. */
  limit: number;
  /** What is used while this is empty. */
  fallback: string | null;
  hint: string;
  error?: string;
  /** Two lines instead of one. */
  multiline?: boolean;
}

/**
 * A text setting that shows its limit, and what is used while it is empty.
 *
 * @param props - {@link CountedFieldProps}
 * @returns A labelled text field.
 */
export function CountedField({
  label,
  value,
  onChange,
  limit,
  fallback,
  hint,
  error,
  multiline = false,
}: CountedFieldProps): React.ReactElement {
  const field = {
    label,
    value,
    error,
    maxLength: limit,
    placeholder: fallback ?? undefined,
    hint: (
      <span className={styles.countedHint}>
        <span>{hint}</span>
        <span className={styles.count}>
          {value.length}/{limit}
        </span>
      </span>
    ),
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(event.target.value),
  };
  return multiline ? (
    <Textarea {...field} rows={2} className={styles.shortTextarea} />
  ) : (
    <Input {...field} />
  );
}
