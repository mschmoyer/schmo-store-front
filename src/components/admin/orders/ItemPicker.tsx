'use client';

import React, { useEffect, useState } from 'react';
import { Group, Loader, Select, Text } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';

import type { SellableItem } from '@/lib/billing/manual-orders/search';
import { formatMoney } from '@/lib/billing/money';

import { searchItems } from './manualOrder';
import styles from './orders.module.css';

/** Props for {@link ItemPicker}. */
export interface ItemPickerProps {
  /** Called with each item chosen. The box then empties for the next one. */
  onPick: (item: SellableItem) => void;
}

/**
 * Finds a product, or one option of it, to put on the order.
 *
 * @param props - {@link ItemPickerProps}
 * @returns The search box and its results.
 */
export function ItemPicker({ onPick }: ItemPickerProps): React.ReactElement {
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<SellableItem[]>([]);
  const [searching, setSearching] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const overtaken = new AbortController();
    const timer = setTimeout(
      () => {
        setSearching(true);
        searchItems(search, overtaken.signal)
          .then((found) => {
            setItems(found);
            setError(null);
          })
          .catch((caught: Error) => {
            if (!overtaken.signal.aborted) setError(caught.message);
          })
          .finally(() => {
            if (!overtaken.signal.aborted) setSearching(false);
          });
      },
      search ? 250 : 0
    );
    return () => {
      clearTimeout(timer);
      overtaken.abort();
    };
  }, [search]);

  return (
    <Select
      label="Find a product"
      description="By name, option, SKU or barcode."
      placeholder="Search products"
      leftSection={<IconSearch size={16} />}
      rightSection={searching ? <Loader size="xs" /> : <span />}
      searchable
      searchValue={search}
      onSearchChange={setSearch}
      value={null}
      onChange={(id) => {
        const picked = items.find((item) => item.variantId === id);
        if (picked) onPick(picked);
        setSearch('');
      }}
      data={items.map((item) => ({
        value: item.variantId,
        label: [item.name, item.choice].filter(Boolean).join(', '),
        disabled: item.available === 0,
      }))}
      // The server has already matched the SKU and barcode, which the label does not show.
      filter={({ options }) => options}
      renderOption={({ option }) => {
        const item = items.find((one) => one.variantId === option.value);
        return (
          <Group justify="space-between" wrap="nowrap" gap="sm" w="100%" mih={40}>
            <div>
              <Text size="sm">{option.label}</Text>
              <Text size="xs" c="dimmed">
                {item?.sku}
                {item?.available === 0 ? ' · Out of stock' : item?.available ? ` · ${item.available} left` : ''}
              </Text>
            </div>
            <Text size="sm" className={styles.amount}>
              {formatMoney(item?.unitPriceCents ?? 0)}
            </Text>
          </Group>
        );
      }}
      maxDropdownHeight={320}
      nothingFoundMessage={searching ? 'Searching' : 'Nothing for sale matches that.'}
      error={error}
    />
  );
}
