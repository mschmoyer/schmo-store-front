'use client';

/**
 * The top of the product editor.
 *
 * One heading and one back link at every width. A phone has room for a single line of facts and a
 * menu; wider screens keep badges, the SKU line and the buttons. CSS picks, so nothing flashes.
 */

import React from 'react';
import Link from 'next/link';
import { ActionIcon, Badge, Button, Menu, Text, Title } from '@mantine/core';
import { IconArrowLeft, IconDots, IconEye, IconTrash } from '@tabler/icons-react';

import { PurchaseMoreButton, PurchaseMoreMenuItems, type PurchaseMoreButtonProps } from './PurchaseMore';
import { priceLabel, stockWords, type ProductFacts } from './productSummary';
import styles from './ProductHeader.module.css';

const STOCK_BADGE = {
  in_stock: { color: 'green', label: 'In Stock' },
  low_stock: { color: 'yellow', label: 'Low Stock' },
  out_of_stock: { color: 'red', label: 'Out of Stock' },
  not_tracked: { color: 'gray', label: 'Not Tracked' }
} as const;

/** Props for {@link ProductHeader}. */
export interface ProductHeaderProps {
  product: ProductFacts & {
    id: string;
    name: string;
    override_name?: string | null;
    sku?: string | null;
    updated_at: Date | string;
    is_active: boolean;
    store_slug: string;
    category_info?: { name: string };
  };
  /** What "Purchase more" opens. */
  sourcing: PurchaseMoreButtonProps;
  onDelete: () => void;
}

/**
 * The product's name, state and actions.
 *
 * @param props - {@link ProductHeaderProps}
 * @returns The header.
 */
export function ProductHeader({ product, sourcing, onDelete }: ProductHeaderProps): React.ReactElement {
  const badge = STOCK_BADGE[product.stock_status];
  const preview = {
    component: 'a',
    href: `/store/${product.store_slug}/product/${product.id}`,
    target: '_blank',
    rel: 'noopener'
  } as const;

  return (
    <header className={styles.header}>
      <div className={styles.identity}>
        <ActionIcon
          component={Link}
          href="/admin/products"
          variant="light"
          size="lg"
          className={styles.back}
          aria-label="Back to products"
        >
          <IconArrowLeft size={20} />
        </ActionIcon>
        <Title order={1} className={styles.title}>
          {product.override_name || product.name}
        </Title>
        <div className={styles.badges}>
          {badge && (
            <Badge color={badge.color} variant="light">
              {badge.label}
            </Badge>
          )}
          {!product.is_active && (
            <Badge color="gray" variant="light">
              Unlisted
            </Badge>
          )}
        </div>
        <p className={styles.summary}>
          <span className={styles.dot} data-listed={product.is_active || undefined} aria-hidden="true" />
          {product.is_active ? 'Listed' : 'Unlisted'} · {priceLabel(product)} ·{' '}
          <span className={styles.nowrap}>{stockWords(product)}</span>
        </p>
        <div className={styles.meta}>
          <Text c="dimmed" size="sm">
            {/* A product with options has a SKU per variant; showing one of them as its own misleads. */}
            {!product.has_options && `SKU: ${product.sku} · `}
            Last updated: {new Date(product.updated_at).toLocaleDateString()}
          </Text>
          {product.category_info && (
            <Text c="dimmed" size="sm">
              Category: {product.category_info.name}
            </Text>
          )}
        </div>
      </div>

      <div className={styles.actions}>
        <PurchaseMoreButton {...sourcing} />
        {product.is_active ? (
          <Button
            {...preview}
            variant="light"
            leftSection={<IconEye size={16} />}
            title="Open this product on your storefront"
          >
            Preview
          </Button>
        ) : (
          <Button
            variant="light"
            leftSection={<IconEye size={16} />}
            title="Drafts are not on the storefront yet. Publish to see this live."
            disabled
          >
            Preview
          </Button>
        )}
        <Button variant="light" color="red" leftSection={<IconTrash size={16} />} onClick={onDelete}>
          Delete
        </Button>
      </div>

      <div className={styles.more}>
        <Menu position="bottom-end" shadow="md" width={260}>
          <Menu.Target>
            <ActionIcon variant="subtle" color="ink" size={44} aria-label="More actions">
              <IconDots size={22} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown mah="60dvh" className={styles.menu}>
            <PurchaseMoreMenuItems {...sourcing} />
            {product.is_active ? (
              <Menu.Item {...preview} leftSection={<IconEye size={16} />}>
                Preview
              </Menu.Item>
            ) : (
              <Menu.Item leftSection={<IconEye size={16} />} disabled>
                Preview
                <Text size="xs">Publish it first</Text>
              </Menu.Item>
            )}
            <Menu.Divider />
            <Menu.Item color="red" leftSection={<IconTrash size={16} />} onClick={onDelete}>
              Delete
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </div>
    </header>
  );
}
