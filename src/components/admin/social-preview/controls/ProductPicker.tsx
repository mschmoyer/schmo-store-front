'use client';

import * as React from 'react';
import { IconSearch, IconX } from '@tabler/icons-react';

import { Button, Checkbox, Input, ProductImage } from '@/components/ui';
import { cn } from '@/lib/design/cn';
import { SOCIAL_MAX_PRODUCTS } from '@/lib/social-preview/settings';

import type { SocialPreviewProduct } from '../types';
import styles from './controls.module.css';

/** With fewer products than this, reading the list is quicker than searching it. */
const SEARCH_FROM = 8;

export interface ProductPickerProps {
  products: SocialPreviewProduct[];
  /** All published products, which can be more than are listed. */
  published: number;
  chosen: string[];
  onChange: (productIds: string[]) => void;
  error?: string;
}

/**
 * Choose which products the card shows.
 *
 * @param props - {@link ProductPickerProps}
 * @returns The chosen products and the list to choose from.
 */
export function ProductPicker({
  products,
  published,
  chosen,
  onChange,
  error,
}: ProductPickerProps): React.ReactElement {
  const id = React.useId();
  const [query, setQuery] = React.useState('');

  const full = chosen.length >= SOCIAL_MAX_PRODUCTS;
  const words = query.trim().toLowerCase();
  const matches = products.filter((product) => product.name.toLowerCase().includes(words));
  const remove = (productId: string): void =>
    onChange(chosen.filter((other) => other !== productId));

  return (
    <div className={styles.group} role="group" aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`} className={styles.legend}>
        Products
      </span>
      <p className={styles.message} role="status">
        {summary(products.length, chosen.length)}
      </p>

      {chosen.length > 0 ? (
        <ul className={styles.chosen}>
          {chosen.map((productId) => {
            const product = products.find((other) => other.id === productId);
            /* It can be unpublished since, or past the end of the list we were sent. */
            const name = product?.name ?? 'A product you chose earlier';
            return (
              <li key={productId}>
                <ProductImage
                  className={styles.productThumb}
                  src={product?.imageUrl}
                  name={name}
                  alt=""
                  sizes="40px"
                />
                <span className={styles.productName}>{name}</span>
                <Button
                  variant="ghost"
                  size="sm"
                  iconOnly
                  aria-label={`Remove ${name}`}
                  onClick={() => remove(productId)}
                >
                  <IconX size={16} aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {products.length >= SEARCH_FROM ? (
        <Input
          type="search"
          aria-label="Search products"
          placeholder="Search products"
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            /* The picker is inside the form, where Enter would save. */
            if (event.key === 'Enter') event.preventDefault();
          }}
        />
      ) : null}

      {products.length > 0 ? (
        <ul className={styles.productList}>
          {matches.map((product) => {
            const checked = chosen.includes(product.id);
            return (
              <li key={product.id}>
                <Checkbox
                  className={styles.productRow}
                  checked={checked}
                  disabled={full && !checked}
                  onChange={() =>
                    checked ? remove(product.id) : onChange([...chosen, product.id])
                  }
                  label={
                    <span className={styles.productLabel}>
                      <ProductImage
                        className={styles.productThumb}
                        src={product.imageUrl}
                        name={product.name}
                        alt=""
                        sizes="40px"
                      />
                      <span className={styles.productName}>{product.name}</span>
                    </span>
                  }
                />
              </li>
            );
          })}
          {matches.length === 0 ? (
            <li className={styles.noMatch}>No product has that in its name.</li>
          ) : null}
        </ul>
      ) : null}

      {published > products.length && products.length > 0 ? (
        <p className={styles.message}>
          Listing {products.length} of your {published} published products.
        </p>
      ) : null}
      {error ? <p className={cn(styles.message, styles.error)}>{error}</p> : null}
    </div>
  );
}

/**
 * Where the choice stands, in a sentence.
 *
 * @param available - How many products can be chosen.
 * @param chosen - How many are.
 * @returns The sentence.
 */
function summary(available: number, chosen: number): string {
  if (available === 0 && chosen === 0) {
    return 'Your store has no published products yet. Publish one to use this layout.';
  }
  if (chosen === 0) return 'None chosen, so we use your featured products, then your newest.';
  if (chosen >= SOCIAL_MAX_PRODUCTS) {
    return `${chosen} chosen. That is as many as the card holds. Remove one to swap it.`;
  }
  return `${chosen} chosen. You can add ${SOCIAL_MAX_PRODUCTS - chosen} more.`;
}
