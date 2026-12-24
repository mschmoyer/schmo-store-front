'use client';

/**
 * "Purchase more": the way from something that was sold to the supplier page it is ordered on.
 *
 * It only opens a page. Nothing is ordered, no stock moves and no purchase order is raised, so the
 * wording always names the site that is about to open.
 */

import React from 'react';
import Link from 'next/link';
import { Anchor, Button, Menu, Text } from '@mantine/core';
import { IconChevronDown, IconExternalLink, IconLink } from '@tabler/icons-react';

import { openableSourcing } from '@/lib/catalog/sourcing';

/** Keeps the supplier's page from reaching back into the admin, or learning which page linked to it. */
const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer' } as const;

/** Props for {@link OrderLineSourcing}. */
export interface OrderLineSourcingProps {
  productId: string;
  /** What was sold, for the accessible name. */
  name: string;
  url: string | null;
  supplierName: string | null;
  /** The variant sold is gone, so this is the product's page and may not be the same item. */
  variantRemoved?: boolean;
}

/**
 * The sourcing link under one order line, or the way to add one.
 *
 * @param props - {@link OrderLineSourcingProps}
 * @returns A link out to the supplier, or a link to the product's sourcing fields.
 */
export function OrderLineSourcing({
  productId,
  name,
  url,
  supplierName,
  variantRemoved = false,
}: OrderLineSourcingProps): React.ReactElement {
  const target = openableSourcing(url);
  if (!target) {
    return (
      <Anchor
        component={Link}
        href={`/admin/products/${productId}#sourcing`}
        size="xs"
        c="dimmed"
        aria-label={`Add sourcing link for ${name}`}
      >
        Add sourcing link
      </Anchor>
    );
  }
  return (
    <>
      <Anchor
        href={target.href}
        {...EXTERNAL}
        size="xs"
        aria-label={`Purchase more ${name} on ${target.host} (opens in a new tab)`}
      >
        Purchase more <IconExternalLink size={12} className="inline" aria-hidden="true" />
      </Anchor>
      <Text size="xs" c="dimmed">
        {supplierName ? `${supplierName} · ${target.host}` : target.host}
      </Text>
      {variantRemoved ? (
        <Text size="xs" c="dimmed">
          This variant was removed. The link is the product&rsquo;s.
        </Text>
      ) : null}
    </>
  );
}

/** Props for {@link PurchaseMoreButton}. */
export interface PurchaseMoreButtonProps {
  url: string | null;
  /** Variants with a link of their own. */
  variants: ReadonlyArray<{ id: string; title: string; sourcing_url: string }>;
  supplierName: string | null;
  /** Take the merchant to the field that is missing. */
  onAdd: () => void;
}

/**
 * The product page's "Purchase more" action.
 *
 * One link opens directly. Several open a menu, because guessing which size was meant is how the
 * wrong one gets ordered.
 *
 * @param props - {@link PurchaseMoreButtonProps}
 * @returns A link, a menu of links, or a button leading to the empty field.
 */
export function PurchaseMoreButton({
  url,
  variants,
  supplierName,
  onAdd,
}: PurchaseMoreButtonProps): React.ReactElement {
  const product = openableSourcing(url);
  const choices = [
    ...(product ? [{ key: 'product', label: variants.length > 0 ? 'Any other variant' : 'Product', ...product }] : []),
    ...variants.flatMap(({ id, title, sourcing_url }) => {
      const target = openableSourcing(sourcing_url);
      return target ? [{ key: id, label: title, ...target }] : [];
    }),
  ];

  if (choices.length === 0) {
    return (
      <Button variant="default" leftSection={<IconLink size={16} />} onClick={onAdd}>
        Add sourcing link
      </Button>
    );
  }

  if (choices.length === 1 && product) {
    return (
      <Button
        component="a"
        href={product.href}
        {...EXTERNAL}
        variant="light"
        leftSection={<IconExternalLink size={16} />}
        title={`Opens ${product.host} in a new tab. Nothing is ordered until you order it there.`}
        aria-label={`Purchase more on ${product.host} (opens in a new tab)`}
      >
        Purchase more
      </Button>
    );
  }

  return (
    <Menu position="bottom-end" shadow="md" width={280}>
      <Menu.Target>
        <Button variant="light" rightSection={<IconChevronDown size={16} />}>
          Purchase more
        </Button>
      </Menu.Target>
      <Menu.Dropdown mah={360} className="overflow-y-auto">
        <Menu.Label>{supplierName ? `Opens ${supplierName} in a new tab` : 'Opens in a new tab'}</Menu.Label>
        {choices.map((choice) => (
          <Menu.Item
            key={choice.key}
            component="a"
            href={choice.href}
            {...EXTERNAL}
            rightSection={<IconExternalLink size={14} aria-hidden="true" />}
          >
            {choice.label}
            <Text size="xs" c="dimmed">
              {choice.host}
            </Text>
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
