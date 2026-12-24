'use client';

import React from 'react';
import { Group, Radio, Text } from '@mantine/core';

import type { PagePrice } from '@/lib/catalog/page-import/types';

import { describePrice, priceIsUsable, type PriceUse } from './review';

/** Props for {@link PagePriceQuestion}. */
export interface PagePriceQuestionProps {
  price: PagePrice | null;
  storeCurrency: string;
  value: PriceUse;
  onChange: (use: PriceUse) => void;
}

/**
 * Asks what the price on the page is.
 *
 * A supplier's page shows what the merchant pays, and their own old shop shows what they charge. The
 * page looks the same either way, and a wrong guess would sell stock at cost.
 *
 * @param props - {@link PagePriceQuestionProps}
 * @returns The question, or why there is none.
 */
export function PagePriceQuestion({
  price,
  storeCurrency,
  value,
  onChange,
}: PagePriceQuestionProps): React.ReactElement {
  if (!price) {
    return (
      <Text size="sm" c="dimmed">
        We found no price on this page.
      </Text>
    );
  }
  if (!priceIsUsable(price, storeCurrency)) {
    return (
      <Text size="sm" c="dimmed">
        The page shows {describePrice(price)}. Your store sells in {storeCurrency}, so enter your own prices.
      </Text>
    );
  }
  return (
    <Radio.Group
      label={`The page shows ${describePrice(price)}. What is that to you?`}
      description={price.currency ? undefined : `The page does not name a currency. Your store sells in ${storeCurrency}.`}
      value={value}
      onChange={(use) => onChange(use as PriceUse)}
    >
      <Group mt="xs" gap="lg">
        <Radio value="none" label="Leave it out" />
        <Radio value="price" label="What I will charge" />
        <Radio value="cost" label="What I pay for it" />
      </Group>
    </Radio.Group>
  );
}
