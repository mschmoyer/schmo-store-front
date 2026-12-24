'use client';

/**
 * The variants on a phone: a list that names each one beside its price, in place of a table three
 * screens wide.
 */

import React from 'react';
import { Button, Group, Text } from '@mantine/core';

import { rowValues, type DraftOption, type DraftRow } from './editorState';
import type { RowIssue } from './issues';
import { VariantListRow } from './VariantListRow';
import styles from './variants.module.css';

/** Props for {@link VariantList}. */
export interface VariantListProps {
  options: readonly DraftOption[];
  /** One page of rows. */
  rows: readonly DraftRow[];
  titles: ReadonlyMap<string, string>;
  /** Each saved row as it was loaded, to mark the ones since changed. */
  originals: ReadonlyMap<string, string>;
  issues: ReadonlyMap<string, readonly RowIssue[]>;
  imageUrl: (id: string | null) => string | null;
  total: number;
  matching: number;
  selecting: boolean;
  selected: ReadonlySet<string>;
  chosen: number;
  /** The bulk edit controls, shown while selecting. */
  bulk: React.ReactNode;
  onSelecting: (on: boolean) => void;
  onSelectAll: () => void;
  onSelect: (key: string, selected: boolean) => void;
  onRemoveChosen: () => void;
  onOpen: (key: string) => void;
}

/**
 * The colour of the first of a row's values that has one.
 *
 * @param options - The options.
 * @param row - The row.
 * @returns A hex colour, or null.
 */
function swatchOf(options: readonly DraftOption[], row: DraftRow): string | null {
  const values = rowValues(options, row);
  for (const [at, option] of options.entries()) {
    const swatch = option.values.find((value) => value.value === values[at])?.swatch;
    if (swatch) return swatch;
  }
  return null;
}

/**
 * Rows, and the controls for selecting several.
 *
 * @param props - {@link VariantListProps}
 * @returns The list.
 */
export function VariantList({
  options,
  rows,
  titles,
  originals,
  issues,
  imageUrl,
  total,
  matching,
  selecting,
  selected,
  chosen,
  bulk,
  onSelecting,
  onSelectAll,
  onSelect,
  onRemoveChosen,
  onOpen,
}: VariantListProps): React.ReactElement {
  const count = (n: number): string => n.toLocaleString('en-US');

  return (
    <>
      <Group justify="space-between" wrap="nowrap" gap="xs">
        <Text size="sm" aria-live="polite">
          {selecting
            ? `${count(chosen)} selected`
            : `${matching === total ? '' : `${count(matching)} of `}${count(total)} variant${total === 1 ? '' : 's'}`}
        </Text>
        <Button variant="default" className={styles.target} onClick={() => onSelecting(!selecting)}>
          {selecting ? 'Done' : 'Select'}
        </Button>
      </Group>

      {selecting && (
        <>
          <Group gap="xs" className={styles.actions}>
            <Button variant="light" className={styles.target} onClick={onSelectAll}>
              Select all {count(matching)} matching
            </Button>
            {chosen > 0 && (
              <Button
                variant="light"
                color="red"
                className={styles.target}
                disabled={chosen === total}
                onClick={onRemoveChosen}
              >
                Remove selected
              </Button>
            )}
          </Group>
          {bulk}
        </>
      )}

      <ul className={styles.list} aria-label="Variants">
        {rows.map((row) => (
          <VariantListRow
            key={row.key}
            row={row}
            title={titles.get(row.key) ?? ''}
            imageUrl={imageUrl(row.imageMediaId)}
            swatch={swatchOf(options, row)}
            edited={!!row.id && originals.get(row.id) !== JSON.stringify(row)}
            issues={issues.get(row.key)}
            selecting={selecting}
            selected={selected.has(row.key)}
            onOpen={onOpen}
            onSelect={onSelect}
          />
        ))}
      </ul>
    </>
  );
}
