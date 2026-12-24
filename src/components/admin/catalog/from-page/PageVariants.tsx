'use client';

import React, { memo, useCallback } from 'react';
import { Checkbox, Group, ScrollArea, Stack, Switch, Table, Text, TextInput } from '@mantine/core';

import { formatMoney } from '@/lib/billing/money';
import type { PageOption } from '@/lib/catalog/page-import/types';

import styles from './fromPage.module.css';
import { variantMoney, type Review, type ReviewVariant } from './review';

/** Props for {@link PageVariants}. */
export interface PageVariantsProps {
  review: Review;
  options: readonly PageOption[];
  storeCurrency: string;
  onChange: (change: (review: Review) => Review) => void;
}

/**
 * The page's options, and which of its variants to bring over.
 *
 * Names and SKUs can be changed here because a clash stops the save. Everything else about a variant
 * has a better editor on the product page.
 *
 * @param props - {@link PageVariantsProps}
 * @returns The section.
 */
export function PageVariants({
  review,
  options,
  storeCurrency,
  onChange,
}: PageVariantsProps): React.ReactElement {
  const included = review.variants.filter((variant) => variant.included).length;
  const patch = useCallback(
    (key: string, change: Partial<ReviewVariant>) =>
      onChange((before) => ({
        ...before,
        variants: before.variants.map((variant) => (variant.key === key ? { ...variant, ...change } : variant)),
      })),
    [onChange]
  );
  const show = (cents: number | null): string => (cents === null ? 'Not set' : formatMoney(cents, storeCurrency));

  return (
    <Stack gap="md">
      <Switch
        label="Bring the options over"
        description="Off, this is saved as one product with no choices."
        checked={review.useOptions}
        onChange={(event) => {
          const useOptions = event.currentTarget.checked;
          onChange((before) => ({ ...before, useOptions }));
        }}
      />
      {review.useOptions && (
        <>
          {options.map((option, at) => (
            <TextInput
              key={at}
              label={`Option ${at + 1}`}
              description={summarize(option.values)}
              maxLength={60}
              value={review.optionNames[at]}
              onChange={(event) => {
                const name = event.currentTarget.value;
                onChange((before) => ({
                  ...before,
                  optionNames: before.optionNames.map((other, index) => (index === at ? name : other)),
                }));
              }}
            />
          ))}
          <Group justify="space-between">
            <Text size="sm" role="status">
              {included} of {review.variants.length} variants picked
            </Text>
            <Checkbox
              size="xs"
              label="Pick all"
              checked={included === review.variants.length}
              indeterminate={included > 0 && included < review.variants.length}
              onChange={(event) => {
                const on = event.currentTarget.checked;
                onChange((before) => ({
                  ...before,
                  variants: before.variants.map((variant) => ({ ...variant, included: on })),
                }));
              }}
            />
          </Group>
          <ScrollArea.Autosize className={styles.scroll} type="auto">
            <Table stickyHeader>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Variant</Table.Th>
                  <Table.Th>SKU</Table.Th>
                  <Table.Th>Price</Table.Th>
                  <Table.Th>Cost</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {review.variants.map((variant) => {
                  const money = variantMoney(review, variant);
                  return (
                    <VariantLine
                      key={variant.key}
                      variant={variant}
                      price={show(money.priceCents)}
                      cost={show(money.costCents)}
                      onPatch={patch}
                    />
                  );
                })}
              </Table.Tbody>
            </Table>
          </ScrollArea.Autosize>
        </>
      )}
    </Stack>
  );
}

interface VariantLineProps {
  variant: ReviewVariant;
  price: string;
  cost: string;
  onPatch: (key: string, change: Partial<ReviewVariant>) => void;
}

/** One variant. Memoized because a page can list 250 and typing in one must not redraw the rest. */
const VariantLine = memo(function VariantLine({
  variant,
  price,
  cost,
  onPatch,
}: VariantLineProps): React.ReactElement {
  const title = variant.options.join(' / ');
  return (
    <Table.Tr>
      <Table.Th scope="row">
        <Checkbox
          classNames={{ label: styles.title }}
          label={title}
          checked={variant.included}
          onChange={(event) => onPatch(variant.key, { included: event.currentTarget.checked })}
        />
      </Table.Th>
      <Table.Td>
        <TextInput
          size="xs"
          className={styles.sku}
          aria-label={`SKU for ${title}`}
          placeholder="Generated"
          maxLength={100}
          disabled={!variant.included}
          value={variant.sku}
          onChange={(event) => onPatch(variant.key, { sku: event.currentTarget.value })}
        />
      </Table.Td>
      <Table.Td>{price}</Table.Td>
      <Table.Td>{cost}</Table.Td>
    </Table.Tr>
  );
});

/**
 * Name an option's values without filling the screen.
 *
 * @param values - The values.
 * @returns The first dozen, and how many more there are.
 */
function summarize(values: readonly string[]): string {
  const shown = values.slice(0, 12).join(', ');
  return values.length > 12 ? `${shown} and ${values.length - 12} more` : shown;
}
