'use client';

import * as React from 'react';

import { valueStates } from '@/lib/catalog/variants';

import { cx, storeUi } from '../ui';
import { useVariantSelection } from './VariantSelection';
import styles from './VariantSelector.module.css';

/** What each state adds to a choice's spoken name. The drawing alone would not reach everyone. */
const SPOKEN = {
  available: '',
  'sold-out': ', sold out',
  missing: ', not made with your other choices',
} as const;

/**
 * The option choices on a product page.
 *
 * Each option is a group of real radio buttons, so arrow keys, focus and "2 of 4" announcements are
 * the browser's own. A sold-out choice is marked but can still be chosen: the shopper is entitled to
 * see that their size exists and has run out. A choice that does not go with the others can be chosen
 * too, and clears the ones it does not go with. Disabling it would leave someone on "L, Black" with
 * no way to reach a shop's only other combination, "XL, White".
 *
 * @returns The choices, or null when the product has none.
 */
export function VariantSelector() {
  const state = useVariantSelection();
  const groupId = React.useId();
  if (!state) return null;
  const { options, variants, selection, choose } = state;

  return (
    <div className={styles.groups}>
      {options.map((option, optionIndex) => {
        const chosen = selection[optionIndex];
        const swatches = option.values.some((entry) => entry.swatch);
        return (
          <fieldset key={option.id ?? option.name} className={styles.group}>
            <legend className={styles.legend}>
              <span className={styles.legendName}>{option.name}</span>
              <span className={styles.legendValue}>{chosen ?? 'Choose one'}</span>
            </legend>
            <div className={styles.row}>
              {valueStates(option, optionIndex, variants, selection).map((entry) => (
                <label
                  key={entry.value}
                  className={cx(styles.choice, swatches && styles.withSwatch)}
                  data-state={entry.state}
                >
                  <input
                    type="radio"
                    className={storeUi.srOnly}
                    name={`${groupId}-${optionIndex}`}
                    value={entry.value}
                    checked={chosen === entry.value}
                    onChange={() => choose(optionIndex, entry.value)}
                    aria-label={`${entry.value}${SPOKEN[entry.state]}`}
                  />
                  {entry.swatch ? (
                    <svg className={styles.ink} viewBox="0 0 20 20" aria-hidden="true">
                      <circle cx="10" cy="10" r="9.5" fill={entry.swatch} />
                    </svg>
                  ) : null}
                  <span aria-hidden="true">{entry.value}</span>
                </label>
              ))}
            </div>
          </fieldset>
        );
      })}
    </div>
  );
}
