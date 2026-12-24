'use client';

import * as React from 'react';

import {
  chooseValue,
  findVariant,
  openingSelection,
  type ProductOption,
  type StorefrontVariant,
} from '@/lib/catalog/variants';

/** The shopper's choice on a product page, shared by the gallery, the price and the buy box. */
export interface VariantSelectionState {
  options: ProductOption[];
  variants: StorefrontVariant[];
  /** One entry per option, null where nothing is chosen. */
  selection: (string | null)[];
  /** The variant chosen, once every option is. */
  selected: StorefrontVariant | null;
  /** Choose a value on one option. */
  choose: (optionIndex: number, value: string) => void;
}

const VariantContext = React.createContext<VariantSelectionState | null>(null);

export interface VariantSelectionProviderProps {
  options: ProductOption[];
  variants: StorefrontVariant[];
  /** From `?variant=`, read on the server so a shared link renders its variant at once. */
  linkedVariantId: string | null;
  children: React.ReactNode;
}

/**
 * Hold which variant of a product is chosen, and keep the address bar on it.
 *
 * The address is replaced rather than pushed: trying four colours should not take four presses of
 * Back to undo. It names a variant only when one is fully chosen, so a copied link always opens on
 * exactly what the sender was looking at.
 *
 * @param props - {@link VariantSelectionProviderProps}
 * @returns The provider
 */
export function VariantSelectionProvider({
  options,
  variants,
  linkedVariantId,
  children,
}: VariantSelectionProviderProps) {
  const [selection, setSelection] = React.useState(() =>
    openingSelection(options, variants, linkedVariantId),
  );
  const selected = React.useMemo(() => findVariant(variants, selection), [variants, selection]);

  const choose = React.useCallback(
    (optionIndex: number, value: string): void => {
      const next = chooseValue(variants, selection, optionIndex, value);
      setSelection(next);

      const url = new URL(window.location.href);
      const variant = findVariant(variants, next);
      if (variant) url.searchParams.set('variant', variant.id);
      else url.searchParams.delete('variant');
      window.history.replaceState(null, '', url);
    },
    [variants, selection],
  );

  const value = React.useMemo(
    () => ({ options, variants, selection, selected, choose }),
    [options, variants, selection, selected, choose],
  );
  return <VariantContext.Provider value={value}>{children}</VariantContext.Provider>;
}

/**
 * Read the shopper's choice.
 *
 * @returns The selection, or null for a product without options.
 */
export function useVariantSelection(): VariantSelectionState | null {
  return React.useContext(VariantContext);
}
