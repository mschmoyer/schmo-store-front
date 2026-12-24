'use client';

/**
 * The product editor's sections on a phone.
 *
 * Eight tabs do not fit, and a row that scrolls sideways hides most of them. This is one bar naming
 * the section that is open, which stays in reach while the page scrolls, and a sheet listing all.
 */

import React, { useState } from 'react';
import { Drawer, VisuallyHidden } from '@mantine/core';
import { IconChevronDown } from '@tabler/icons-react';

import { TABS, revealSection, type ProductTab } from './productTabs';
import type { SectionStatus } from './productSummary';
import styles from './SectionPicker.module.css';

/** Props for {@link SectionPicker}. */
export interface SectionPickerProps {
  tab: ProductTab;
  onTabChange: (tab: ProductTab) => void;
  /** What each section says beside its name. */
  statuses: Partial<Record<ProductTab, SectionStatus>>;
  /** Refused fields, by section. */
  errorCounts: Partial<Record<ProductTab, number>>;
  variantsUnsaved: boolean;
}

/**
 * The bar and its sheet.
 *
 * @param props - {@link SectionPickerProps}
 * @returns The phone's section picker; CSS hides it on wider screens.
 */
export function SectionPicker({
  tab,
  onTabChange,
  statuses,
  errorCounts,
  variantsUnsaved
}: SectionPickerProps): React.ReactElement {
  const [opened, setOpened] = useState(false);
  const current = TABS.find(({ value }) => value === tab)?.label;
  const errors = Object.values(errorCounts).reduce((sum, count) => sum + (count ?? 0), 0);

  const choose = (next: ProductTab) => {
    setOpened(false);
    onTabChange(next);
    /* After the panel has rendered. Focus returns to the bar, which names the new section. */
    requestAnimationFrame(() => revealSection(next, 'past'));
  };

  return (
    <>
      <div className={styles.bar}>
        <button type="button" className={styles.trigger} aria-haspopup="dialog" onClick={() => setOpened(true)}>
          <span className={styles.current}>
            <VisuallyHidden>Section: </VisuallyHidden>
            {current}
          </span>
          {errors > 0 && (
            <span className={styles.count}>
              {errors}
              <VisuallyHidden> to fix</VisuallyHidden>
            </span>
          )}
          <IconChevronDown size={18} aria-hidden="true" />
        </button>
      </div>

      <Drawer
        opened={opened}
        onClose={() => setOpened(false)}
        position="bottom"
        title="Go to"
        classNames={{ content: styles.sheet, body: styles.body, title: styles.title }}
        closeButtonProps={{ 'aria-label': 'Close' }}
      >
        <ul className={styles.list}>
          {TABS.map(({ value, label }) => {
            const count = errorCounts[value] ?? 0;
            const status =
              count > 0
                ? { text: `${count} to fix`, tone: 'error' }
                : value === 'variants' && variantsUnsaved
                  ? { text: 'Unsaved', tone: 'warn' }
                  : { text: statuses[value]?.text, tone: statuses[value]?.warn ? 'warn' : undefined };
            return (
              <li key={value}>
                <button
                  type="button"
                  className={styles.section}
                  aria-current={value === tab ? 'true' : undefined}
                  onClick={() => choose(value)}
                >
                  <span>{label}</span>
                  <span className={styles.status} data-tone={status.tone}>
                    {status.text}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </Drawer>
    </>
  );
}
