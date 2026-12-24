'use client';

/**
 * Setting one field on every selected variant.
 */

import React, { useState } from 'react';
import { Button, Group, NativeSelect, TextInput } from '@mantine/core';

import { parseSourcingUrl } from '@/lib/catalog/sourcing';

import { moneyFormat, optionalMoneyFormat, stockFormat, weightFormat } from './DraftInput';
import type { RowFields, WeightUnit } from './editorState';
import { WEIGHT_UNITS } from './VariantRow';
import styles from './variants.module.css';

const FIELDS = [
  { value: 'priceCents', label: 'Price' },
  { value: 'salePriceCents', label: 'Sale price' },
  { value: 'costCents', label: 'Cost' },
  { value: 'stock', label: 'Stock' },
  { value: 'weight', label: 'Weight' },
  { value: 'requiresShipping', label: 'Requires shipping' },
  { value: 'trackInventory', label: 'Track stock' },
  { value: 'allowBackorder', label: 'Allow backorder' },
  { value: 'isActive', label: 'Visible' },
  { value: 'imageMediaId', label: 'Image' },
  { value: 'sourcingUrl', label: 'Sourcing link' },
] as const;

type Field = (typeof FIELDS)[number]['value'];

const FLAGS: Field[] = ['requiresShipping', 'trackInventory', 'allowBackorder', 'isActive'];

/**
 * Read the typed value as a change to a row.
 *
 * @param field - The field chosen.
 * @param text - What was typed, or `yes`/`no` for a flag.
 * @param unit - The weight unit chosen.
 * @returns The change, or null when the text is not a value for the field.
 */
export function bulkPatch(field: Field, text: string, unit: WeightUnit): Partial<RowFields> | null {
  if (FLAGS.includes(field)) return { [field]: text !== 'no' };
  if (field === 'sourcingUrl') {
    const link = parseSourcingUrl(text);
    return link.error === undefined ? { sourcingUrl: link.url ?? '' } : null;
  }
  const format = {
    priceCents: moneyFormat,
    salePriceCents: optionalMoneyFormat,
    costCents: optionalMoneyFormat,
    stock: stockFormat,
    weight: weightFormat,
  }[field as 'priceCents' | 'salePriceCents' | 'costCents' | 'stock' | 'weight'];
  const value = format?.parse(text.trim());
  if (value === undefined) return null;
  return field === 'weight' ? { weight: value, weightUnit: unit } : { [field]: value };
}

/** Props for {@link BulkEditBar}. */
export interface BulkEditBarProps {
  count: number;
  onApply: (patch: Partial<RowFields>) => void;
  onImage: () => void;
}

/**
 * The bulk edit controls.
 *
 * @param props - {@link BulkEditBarProps}
 * @returns The bar.
 */
export function BulkEditBar({ count, onApply, onImage }: BulkEditBarProps): React.ReactElement {
  const [field, setField] = useState<Field>('priceCents');
  const [text, setText] = useState('');
  const [unit, setUnit] = useState<WeightUnit>('lb');
  const isFlag = FLAGS.includes(field);
  const patch = bulkPatch(field, text, unit);
  const clears = ['salePriceCents', 'costCents', 'weight', 'sourcingUrl'].includes(field);

  return (
    <Group align="flex-end" gap="xs" role="group" aria-label="Bulk edit" className={styles.bulk}>
      <NativeSelect
        size="xs"
        label={`Change for ${count} selected`}
        data={[...FIELDS]}
        value={field}
        onChange={(event) => {
          setField(event.currentTarget.value as Field);
          setText('');
        }}
      />
      {isFlag && (
        <NativeSelect
          size="xs"
          label="Set to"
          data={[
            { value: 'yes', label: 'Yes' },
            { value: 'no', label: 'No' },
          ]}
          value={text || 'yes'}
          onChange={(event) => setText(event.currentTarget.value)}
        />
      )}
      {!isFlag && field !== 'imageMediaId' && (
        <TextInput
          size="xs"
          label="Set to"
          placeholder={clears ? 'Empty to clear' : undefined}
          value={text}
          onChange={(event) => setText(event.currentTarget.value)}
        />
      )}
      {field === 'weight' && (
        <NativeSelect
          size="xs"
          label="Unit"
          data={WEIGHT_UNITS}
          value={unit}
          onChange={(event) => setUnit(event.currentTarget.value as WeightUnit)}
        />
      )}
      {field === 'imageMediaId' ? (
        <Button size="xs" onClick={onImage}>
          Choose image
        </Button>
      ) : (
        <Button size="xs" disabled={!patch} onClick={() => patch && onApply(patch)}>
          Apply
        </Button>
      )}
    </Group>
  );
}
