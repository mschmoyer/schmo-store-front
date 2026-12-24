'use client';

/**
 * Every field of one variant, full screen, with its name always in sight.
 *
 * It edits the same draft the table does, so closing it saves nothing and loses nothing.
 */

import React from 'react';
import { ActionIcon, Alert, Button, Checkbox, Drawer, NativeSelect, Text, TextInput, UnstyledButton } from '@mantine/core';
import { IconChevronLeft, IconChevronRight, IconPhoto, IconTrash } from '@tabler/icons-react';

import { MAX_SOURCING_URL } from '@/lib/catalog/sourcing';

import { DraftInput, moneyFormat, optionalMoneyFormat, stockFormat, weightFormat } from './DraftInput';
import type { DraftRow, RowFields, WeightUnit } from './editorState';
import type { RowIssue } from './issues';
import { WEIGHT_UNITS } from './VariantRow';
import styles from './variants.module.css';

/** Fields with a box of their own to say a problem under. */
const SHOWN = ['sku', 'barcode', 'priceCents', 'salePriceCents', 'costCents', 'stock', 'weight', 'sourcingUrl'];

type Flag = 'trackInventory' | 'allowBackorder' | 'requiresShipping' | 'isActive';

/** Props for {@link VariantSheet}. */
export interface VariantSheetProps {
  /** The variant being edited, or undefined when closed. */
  row?: DraftRow;
  title: string;
  imageUrl: string | null;
  issues?: readonly RowIssue[];
  removable: boolean;
  /** Place in the list being walked, from 0. */
  at: number;
  count: number;
  /** True while another dialog is over this one, which then owns Escape and focus. */
  covered: boolean;
  onStep: (by: -1 | 1) => void;
  onClose: () => void;
  onPatch: (key: string, patch: Partial<RowFields>) => void;
  onRemove: (key: string) => void;
  onImage: (key: string) => void;
}

/**
 * The fields, grouped. Keyed by row so that half-typed text never follows to the next variant.
 *
 * @param props - The sheet's props, with a row.
 * @returns The body.
 */
function Fields({
  row,
  title,
  imageUrl,
  issues,
  removable,
  onPatch,
  onRemove,
  onImage,
}: VariantSheetProps & { row: DraftRow }): React.ReactElement {
  const problem = (field: string): string | undefined =>
    issues
      ?.filter((issue) => issue.field === field)
      .map((issue) => issue.message)
      .join('. ') || undefined;
  const others = issues?.filter((issue) => !SHOWN.includes(issue.field)) ?? [];
  const patch = (change: Partial<RowFields>): void => onPatch(row.key, change);

  const flag = (field: Flag, label: string, name = label): React.ReactElement => (
    <Checkbox
      className={styles.flag}
      label={label}
      aria-label={`${name} for ${title}`}
      checked={row[field]}
      onChange={(event) => patch({ [field]: event.currentTarget.checked })}
    />
  );
  const money = (
    field: 'salePriceCents' | 'costCents',
    label: string
  ): React.ReactElement => (
    <DraftInput
      size="md"
      visibleLabel={label}
      label={`${label} for ${title}`}
      value={row[field]}
      kind={optionalMoneyFormat}
      problem={problem(field)}
      invalid={!!problem(field)}
      onCommit={(value) => patch({ [field]: value })}
    />
  );
  const text = (
    field: 'sku' | 'barcode' | 'sourcingUrl',
    label: string,
    maxLength = 255
  ): React.ReactElement => (
    <TextInput
      size="md"
      label={label}
      type={field === 'sourcingUrl' ? 'url' : 'text'}
      placeholder={field === 'sourcingUrl' ? 'Same as product' : undefined}
      aria-label={`${label} for ${title}`}
      aria-invalid={!!problem(field) || undefined}
      error={problem(field)}
      value={row[field]}
      maxLength={maxLength}
      onChange={(event) => patch({ [field]: event.currentTarget.value })}
    />
  );

  return (
    <div className={styles.fields}>
      {others.length > 0 && (
        <Alert color="red" role="alert">
          {others.map((issue) => issue.message).join('. ')}
        </Alert>
      )}
      <fieldset className={styles.group}>
        <legend>Price</legend>
        <div className={styles.pair}>
          <DraftInput
            size="md"
            visibleLabel="Price"
            label={`Price for ${title}`}
            value={row.priceCents}
            kind={moneyFormat}
            problem={problem('priceCents')}
            invalid={!!problem('priceCents')}
            onCommit={(priceCents) => patch({ priceCents })}
          />
          {money('salePriceCents', 'Sale price')}
          {money('costCents', 'Cost')}
        </div>
      </fieldset>
      <fieldset className={styles.group}>
        <legend>Stock</legend>
        <DraftInput
          size="md"
          visibleLabel="Stock"
          label={`Stock for ${title}`}
          value={row.stock}
          kind={stockFormat}
          problem={problem('stock')}
          invalid={!!problem('stock')}
          onCommit={(stock) => patch({ stock })}
        />
        {flag('trackInventory', 'Track stock')}
        {flag('allowBackorder', 'Allow backorder')}
      </fieldset>
      <fieldset className={styles.group}>
        <legend>Shipping</legend>
        {flag('requiresShipping', 'Requires shipping')}
        <div className={styles.pair}>
          <DraftInput
            size="md"
            visibleLabel="Weight"
            label={`Weight for ${title}`}
            value={row.weight}
            kind={weightFormat}
            problem={problem('weight')}
            invalid={!!problem('weight')}
            onCommit={(weight) => patch({ weight })}
          />
          <NativeSelect
            size="md"
            label="Unit"
            aria-label={`Weight unit for ${title}`}
            data={WEIGHT_UNITS}
            value={row.weightUnit}
            onChange={(event) => patch({ weightUnit: event.currentTarget.value as WeightUnit })}
          />
        </div>
      </fieldset>
      <fieldset className={styles.group}>
        <legend>Identity</legend>
        {text('sku', 'SKU')}
        {text('barcode', 'Barcode')}
      </fieldset>
      <fieldset className={styles.group}>
        <legend>Image and listing</legend>
        <UnstyledButton
          className={styles.imageButton}
          aria-label={`Choose image for ${title}`}
          onClick={() => onImage(row.key)}
        >
          <span className={styles.media}>
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={imageUrl} alt="" className={styles.thumbImage} />
            ) : (
              <IconPhoto size={20} />
            )}
          </span>
          <Text size="sm">{imageUrl ? 'Change image' : 'Choose image'}</Text>
        </UnstyledButton>
        {text('sourcingUrl', 'Sourcing link', MAX_SOURCING_URL)}
        {flag('isActive', 'Visible in store', 'Visible')}
      </fieldset>
      <Button
        variant="light"
        color="red"
        className={styles.target}
        leftSection={<IconTrash size={16} />}
        aria-label={`Remove variant ${title}`}
        disabled={!removable}
        onClick={() => onRemove(row.key)}
      >
        Remove variant
      </Button>
    </div>
  );
}

/**
 * The full-height drawer over the list.
 *
 * @param props - {@link VariantSheetProps}
 * @returns The drawer.
 */
export function VariantSheet(props: VariantSheetProps): React.ReactElement {
  const { row, title, at, count, covered, onStep, onClose } = props;
  return (
    <Drawer.Root
      opened={!!row}
      onClose={onClose}
      position="bottom"
      size="100%"
      closeOnEscape={!covered}
      trapFocus={!covered}
    >
      <Drawer.Overlay />
      <Drawer.Content className={styles.sheet}>
        <Drawer.Header className={styles.sheetHeader}>
          <ActionIcon
            variant="default"
            className={styles.step}
            aria-label="Previous variant"
            disabled={at <= 0}
            onClick={() => onStep(-1)}
          >
            <IconChevronLeft size={20} />
          </ActionIcon>
          <div className={styles.sheetName}>
            <Drawer.Title className={styles.sheetTitle}>{title}</Drawer.Title>
            <Text size="xs" c="dimmed">
              {at + 1} of {count}
            </Text>
          </div>
          <ActionIcon
            variant="default"
            className={styles.step}
            aria-label="Next variant"
            disabled={at >= count - 1}
            onClick={() => onStep(1)}
          >
            <IconChevronRight size={20} />
          </ActionIcon>
          <Button className={styles.target} onClick={onClose}>
            Done
          </Button>
        </Drawer.Header>
        <Drawer.Body>{row && <Fields key={row.key} {...props} row={row} />}</Drawer.Body>
      </Drawer.Content>
    </Drawer.Root>
  );
}
