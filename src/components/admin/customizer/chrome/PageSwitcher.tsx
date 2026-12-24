'use client';

/**
 * Moves the customizer between the home page and each custom page.
 *
 * The list is fetched each time the menu opens, because pages are created, published and deleted on
 * another screen, often in another tab.
 */

import * as React from 'react';
import { Menu } from '@mantine/core';
import {
  IconCheck,
  IconChevronDown,
  IconFileText,
  IconHome,
  IconSettings,
} from '@tabler/icons-react';

import { Badge } from '@/components/ui';
import type { StorePageSummary } from '@/lib/storefront-theme';

import { loadPages } from '../api';
import type { PageDetails } from '../state/types';
import styles from './pages.module.css';

export interface PageSwitcherProps {
  /** The custom page that is open, or undefined on the home page. */
  page?: PageDetails;
  /**
   * Open another page.
   * @param slug - A custom page, or null for the home page
   */
  onOpen: (slug: string | null) => void;
}

/**
 * The page switcher.
 * @param props - {@link PageSwitcherProps}
 * @returns A button naming the open page, with a menu of the others
 */
export function PageSwitcher({ page, onOpen }: PageSwitcherProps): React.ReactElement {
  const [pages, setPages] = React.useState<StorePageSummary[] | null>(null);
  const [failed, setFailed] = React.useState(false);

  const load = (): void => {
    setFailed(false);
    loadPages().then(
      (result) => setPages(result.pages),
      () => setFailed(true),
    );
  };

  const CurrentIcon = page ? IconFileText : IconHome;

  return (
    <Menu position="bottom-start" width={280} shadow="md" onOpen={load}>
      <Menu.Target>
        <button
          type="button"
          className={styles.switcher}
          aria-label={`Editing ${page ? page.title : 'Home page'}. Switch page`}
        >
          <CurrentIcon size={15} aria-hidden="true" className={styles.switcherIcon} />
          <span className={styles.switcherName}>{page ? page.title : 'Home page'}</span>
          <IconChevronDown size={14} aria-hidden="true" className={styles.switcherIcon} />
        </button>
      </Menu.Target>

      <Menu.Dropdown>
        <div className={styles.switcherList}>
          <Menu.Item
            leftSection={<IconHome size={15} aria-hidden="true" />}
            rightSection={page ? null : <IconCheck size={14} aria-label="Open now" />}
            onClick={() => onOpen(null)}
          >
            Home page
          </Menu.Item>
          {(pages ?? []).map((entry) => (
            <Menu.Item
              key={entry.slug}
              leftSection={<IconFileText size={15} aria-hidden="true" />}
              rightSection={
                <span className={styles.switcherState}>
                  {entry.published ? null : (
                    <Badge size="sm" tone="neutral">
                      Not published
                    </Badge>
                  )}
                  {entry.slug === page?.slug ? (
                    <IconCheck size={14} aria-label="Open now" />
                  ) : null}
                </span>
              }
              onClick={() => onOpen(entry.slug)}
            >
              {entry.slug === page?.slug ? page.title : entry.title}
            </Menu.Item>
          ))}
        </div>
        {failed ? <p className={styles.switcherNote}>Your other pages could not be loaded.</p> : null}
        {pages === null && !failed ? <p className={styles.switcherNote}>Loading pages…</p> : null}
        <Menu.Divider />
        <Menu.Item
          component="a"
          href="/admin/pages"
          leftSection={<IconSettings size={15} aria-hidden="true" />}
        >
          Add or manage pages
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}
