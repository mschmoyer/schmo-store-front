'use client';

/**
 * One variant in the phone list.
 *
 * Memoised like the table's row, so opening or editing one does not redraw the other forty-nine.
 */

import React from 'react';
import { Checkbox, ColorSwatch, UnstyledButton } from '@mantine/core';
import { IconChevronRight, IconPhoto } from '@tabler/icons-react';

import { formatMoney } from '@/lib/billing/money';

import type { DraftRow } from './editorState';
import type { RowIssue } from './issues';
import styles from './variants.module.css';

/** Props for {@link VariantListRow}. */
export interface VariantListRowProps {
  row: DraftRow;
  title: string;
  imageUrl: string | null;
  /** Shown when there is no image. */
  swatch: string | null;
  edited: boolean;
  issues?: readonly RowIssue[];
  selecting: boolean;
  selected: boolean;
  onOpen: (key: string) => void;
  onSelect: (key: string, selected: boolean) => void;
}

/**
 * A variant's picture, name, SKU, price and stock.
 *
 * @param props - {@link VariantListRowProps}
 * @returns A list item: a button that opens the variant, or a checkbox while selecting.
 */
function ListRow({
  row,
  title,
  imageUrl,
  swatch,
  edited,
  issues,
  selecting,
  selected,
  onOpen,
  onSelect,
}: VariantListRowProps): React.ReactElement {
  const sale = row.salePriceCents !== null && row.salePriceCents < row.priceCents;
  const tags = [!row.id && '(new)', !row.isActive && 'Hidden', row.id && edited && 'Edited'].filter(
    Boolean
  );
  const out = row.trackInventory && row.stock <= 0;

  const content = (
    <>
      <span className={styles.media} aria-hidden="true">
        {imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imageUrl} alt="" className={styles.thumbImage} />
        ) : swatch ? (
          <ColorSwatch component="span" color={swatch} size={44} radius="sm" />
        ) : (
          <IconPhoto size={20} />
        )}
      </span>
      <span className={styles.rowMain}>
        <span className={styles.rowTitle}>{title}</span>{' '}
        <span className={styles.rowSub}>{row.sku}</span>{' '}
        {tags.length > 0 && <span className={styles.rowTags}>{tags.join(' · ')}</span>}
      </span>{' '}
      <span className={styles.rowFigures}>
        <span className={styles.rowPrice}>
          {sale && (
            <>
              <s className={styles.rowSub}>{formatMoney(row.priceCents)}</s>{' '}
            </>
          )}
          {formatMoney(sale ? (row.salePriceCents as number) : row.priceCents)}
        </span>{' '}
        <span className={out ? styles.rowOut : styles.rowSub}>
          {!row.trackInventory
            ? 'Not tracked'
            : out
              ? 'Out of stock'
              : `${row.stock.toLocaleString('en-US')} in stock`}
        </span>
      </span>
    </>
  );
  const problems = issues && (
    <span className={styles.rowIssues}>
      {issues.map((issue) => issue.message).join('. ')}
    </span>
  );

  return (
    <li className={issues ? styles.invalidItem : styles.item} data-invalid={!!issues} data-row={row.key}>
      {selecting ? (
        <label className={styles.rowButton}>
          <span className={styles.rowLine}>
            <span className={styles.check}>
              <Checkbox
                aria-label={`Select ${title}`}
                checked={selected}
                onChange={(event) => onSelect(row.key, event.currentTarget.checked)}
              />
            </span>
            {content}
          </span>
          {problems}
        </label>
      ) : (
        <UnstyledButton className={styles.rowButton} onClick={() => onOpen(row.key)}>
          <span className={styles.rowLine}>
            {content}
            <IconChevronRight size={16} className={styles.chevron} aria-hidden="true" />
          </span>
          {problems}
        </UnstyledButton>
      )}
    </li>
  );
}

export const VariantListRow = React.memo(ListRow);
