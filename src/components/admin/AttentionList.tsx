'use client';

/**
 * What is missing from a listing, each item leading to where it is fixed.
 *
 * A phone shows one row until asked, so that the list does not push every field off the screen.
 */

import React, { useId, useState } from 'react';
import { IconAlertTriangle, IconChevronRight } from '@tabler/icons-react';

import { attentionLabel } from '@/lib/catalog/attention';
import styles from './AttentionList.module.css';

/** Props for {@link AttentionList}. */
export interface AttentionListProps {
  /** Keys from the product route's `needs_attention`. */
  issues: string[];
  onSelect: (issue: string) => void;
}

/**
 * The product's problems.
 *
 * @param props - {@link AttentionListProps}
 * @returns The list, or nothing when there are no problems.
 */
export function AttentionList({ issues, onSelect }: AttentionListProps): React.ReactElement | null {
  const [open, setOpen] = useState(false);
  const listId = useId();
  if (issues.length === 0) return null;

  return (
    <section className={styles.box} aria-label="Needs attention">
      <button
        type="button"
        className={styles.toggle}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((was) => !was)}
      >
        {issues.length} thing{issues.length === 1 ? '' : 's'} to fix
        <IconChevronRight size={18} className={styles.chevron} aria-hidden="true" />
      </button>
      <p className={styles.heading}>
        <IconAlertTriangle size={16} aria-hidden="true" />
        This product needs attention
      </p>
      <ul id={listId} className={styles.list} data-open={open || undefined}>
        {issues.map((issue) => (
          <li key={issue}>
            <button
              type="button"
              className={styles.item}
              onClick={() => {
                setOpen(false);
                onSelect(issue);
              }}
            >
              {attentionLabel(issue)}
              <IconChevronRight size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
