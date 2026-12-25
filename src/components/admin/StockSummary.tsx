'use client';

/**
 * Where stock stands, and the way to change it.
 *
 * Stock is not editable on the product form: it moves through the inventory page, where each change
 * records why. A quantity typed into a form cannot say what happened to the units.
 */

import React from 'react';
import Link from 'next/link';
import { Anchor, Text } from '@mantine/core';

import styles from './StockSummary.module.css';

/** Props for {@link StockSummary}. */
export interface StockSummaryProps {
  available: number;
  committed: number;
  onHand: number;
  tracked: boolean;
  /** Searched for on the inventory page. */
  sku: string;
  /** The inventory page leaves a draft out unless the link asks for it. */
  draft?: boolean;
  /** Set when the product has options: stock is then changed per variant. */
  onOpenVariants?: () => void;
}

/**
 * The current stock position.
 *
 * @param props - {@link StockSummaryProps}
 * @returns The figures and a "Change stock" link.
 */
export function StockSummary({
  available,
  committed,
  onHand,
  tracked,
  sku,
  draft = false,
  onOpenVariants
}: StockSummaryProps): React.ReactElement {
  return (
    <div>
      <Text fw={600}>
        {tracked
          ? `${Number(available)} available · ${Number(committed)} committed · ${Number(onHand)} on hand`
          : 'Stock is not tracked'}
      </Text>
      {onOpenVariants ? (
        <Anchor
          component="button"
          type="button"
          size="sm"
          underline="always"
          className={styles.link}
          onClick={onOpenVariants}
        >
          Change stock
        </Anchor>
      ) : (
        <Anchor
          component={Link}
          href={`/admin/inventory?search=${encodeURIComponent(sku)}${draft ? '&is_active=all' : ''}`}
          size="sm"
          underline="always"
          className={styles.link}
        >
          Change stock
        </Anchor>
      )}
    </div>
  );
}
