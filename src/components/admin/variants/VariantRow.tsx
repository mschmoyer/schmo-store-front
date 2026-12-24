'use client';

/**
 * One variant in the grid.
 *
 * Memoised, so typing in one cell does not redraw the other rows on the page.
 */

import React from 'react';
import { ActionIcon, Checkbox, NativeSelect, Table, TextInput, UnstyledButton } from '@mantine/core';
import { IconPhoto, IconTrash } from '@tabler/icons-react';

import { MAX_SOURCING_URL } from '@/lib/catalog/sourcing';

import { DraftInput, moneyFormat, optionalMoneyFormat, stockFormat, weightFormat } from './DraftInput';
import type { DraftRow, RowFields, WeightUnit } from './editorState';
import type { RowIssue } from './issues';
import styles from './variants.module.css';

/** Weight units offered. */
export const WEIGHT_UNITS: WeightUnit[] = ['lb', 'oz', 'kg', 'g'];

/** Props for {@link VariantRow}. */
export interface VariantRowProps {
  row: DraftRow;
  title: string;
  imageUrl: string | null;
  selected: boolean;
  removable: boolean;
  issues?: readonly RowIssue[];
  onSelect: (key: string, selected: boolean) => void;
  onPatch: (key: string, patch: Partial<RowFields>) => void;
  onRemove: (key: string) => void;
  onImage: (key: string) => void;
}

/**
 * The editable cells of one variant.
 *
 * @param props - {@link VariantRowProps}
 * @returns A table row, followed by another listing its problems when it has any.
 */
function Row({
  row,
  title,
  imageUrl,
  selected,
  removable,
  issues,
  onSelect,
  onPatch,
  onRemove,
  onImage,
}: VariantRowProps): React.ReactElement {
  const bad = (field: string): boolean => issues?.some((issue) => issue.field === field) ?? false;
  const patch = (change: Partial<RowFields>): void => onPatch(row.key, change);
  const flag = (
    field: 'trackInventory' | 'allowBackorder' | 'requiresShipping' | 'isActive',
    label: string
  ): React.ReactElement => (
    <Table.Td>
      <Checkbox
        aria-label={`${label} for ${title}`}
        checked={row[field]}
        onChange={(event) => patch({ [field]: event.currentTarget.checked })}
      />
    </Table.Td>
  );

  return (
    <>
      <Table.Tr
        className={issues ? styles.invalidRow : undefined}
        data-invalid={!!issues}
        data-row={row.key}
      >
        <Table.Td className={styles.selectCell}>
          <Checkbox
            aria-label={`Select ${title}`}
            checked={selected}
            onChange={(event) => onSelect(row.key, event.currentTarget.checked)}
          />
        </Table.Td>
        <Table.Th scope="row" className={styles.title}>
          <span className={styles.titleText}>{title}</span>
          {!row.id && <span className={styles.newTag}> (new)</span>}
        </Table.Th>
        <Table.Td>
          <TextInput
            size="xs"
            className={styles.wide}
            aria-label={`SKU for ${title}`}
            aria-invalid={bad('sku') || undefined}
            error={bad('sku') || undefined}
            value={row.sku}
            maxLength={255}
            onChange={(event) => patch({ sku: event.currentTarget.value })}
          />
        </Table.Td>
        <Table.Td>
          <TextInput
            size="xs"
            className={styles.wide}
            aria-label={`Barcode for ${title}`}
            aria-invalid={bad('barcode') || undefined}
            value={row.barcode}
            maxLength={255}
            onChange={(event) => patch({ barcode: event.currentTarget.value })}
          />
        </Table.Td>
        <Table.Td>
          <DraftInput
            className={styles.narrow}
            label={`Price for ${title}`}
            value={row.priceCents}
            kind={moneyFormat}
            invalid={bad('priceCents')}
            onCommit={(priceCents) => patch({ priceCents })}
          />
        </Table.Td>
        <Table.Td>
          <DraftInput
            className={styles.narrow}
            label={`Sale price for ${title}`}
            value={row.salePriceCents}
            kind={optionalMoneyFormat}
            invalid={bad('salePriceCents')}
            onCommit={(salePriceCents) => patch({ salePriceCents })}
          />
        </Table.Td>
        <Table.Td>
          <DraftInput
            className={styles.narrow}
            label={`Cost for ${title}`}
            value={row.costCents}
            kind={optionalMoneyFormat}
            invalid={bad('costCents')}
            onCommit={(costCents) => patch({ costCents })}
          />
        </Table.Td>
        <Table.Td>
          <DraftInput
            className={styles.narrow}
            label={`Stock for ${title}`}
            value={row.stock}
            kind={stockFormat}
            invalid={bad('stock')}
            onCommit={(stock) => patch({ stock })}
          />
        </Table.Td>
        <Table.Td>
          <div className={styles.weight}>
            <DraftInput
              className={styles.narrow}
              label={`Weight for ${title}`}
              value={row.weight}
              kind={weightFormat}
              invalid={bad('weight')}
              onCommit={(weight) => patch({ weight })}
            />
            <NativeSelect
              size="xs"
              className={styles.unit}
              aria-label={`Weight unit for ${title}`}
              data={WEIGHT_UNITS}
              value={row.weightUnit}
              onChange={(event) => patch({ weightUnit: event.currentTarget.value as WeightUnit })}
            />
          </div>
        </Table.Td>
        {flag('requiresShipping', 'Requires shipping')}
        {flag('trackInventory', 'Track stock')}
        {flag('allowBackorder', 'Allow backorder')}
        {flag('isActive', 'Visible')}
        <Table.Td>
          <UnstyledButton
            className={styles.thumb}
            aria-label={`Choose image for ${title}`}
            onClick={() => onImage(row.key)}
          >
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imageUrl} alt="" className={styles.thumbImage} />
            ) : (
              <IconPhoto size={16} />
            )}
          </UnstyledButton>
        </Table.Td>
        <Table.Td>
          <TextInput
            size="xs"
            type="url"
            className={styles.wide}
            aria-label={`Sourcing link for ${title}`}
            aria-invalid={bad('sourcingUrl') || undefined}
            error={bad('sourcingUrl') || undefined}
            placeholder="Same as product"
            value={row.sourcingUrl}
            maxLength={MAX_SOURCING_URL}
            onChange={(event) => patch({ sourcingUrl: event.currentTarget.value })}
          />
        </Table.Td>
        <Table.Td>
          <ActionIcon
            variant="subtle"
            color="red"
            aria-label={`Remove variant ${title}`}
            disabled={!removable}
            onClick={() => onRemove(row.key)}
          >
            <IconTrash size={16} />
          </ActionIcon>
        </Table.Td>
      </Table.Tr>
      {issues && (
        <Table.Tr className={styles.invalidRow}>
          <Table.Td className={styles.selectCell} />
          <Table.Td colSpan={15} className={styles.issueText}>
            <div className={styles.issueSticky}>
              {title}: {issues.map((issue) => issue.message).join('. ')}
            </div>
          </Table.Td>
        </Table.Tr>
      )}
    </>
  );
}

export const VariantRow = React.memo(Row);
