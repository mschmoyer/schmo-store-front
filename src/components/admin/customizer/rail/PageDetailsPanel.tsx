'use client';

/**
 * A custom page's title and search settings.
 *
 * These live beside its sections because they publish with them: a page's title is part of the page,
 * not of the shop-wide theme.
 */

import * as React from 'react';

import { Input, Switch, Textarea } from '@/components/ui';

import type { PageDetails } from '../state/types';
import styles from '../Customizer.module.css';

export interface PageDetailsPanelProps {
  page: PageDetails;
  /**
   * Change the page.
   * @param patch - The fields that changed
   * @param field - Which control it came from, so typing in one is one undo step
   */
  onChange: (patch: Partial<Omit<PageDetails, 'slug'>>, field: string) => void;
}

/**
 * The page settings panel.
 * @param props - {@link PageDetailsPanelProps}
 * @returns A small form
 */
export function PageDetailsPanel({ page, onChange }: PageDetailsPanelProps): React.ReactElement {
  /** An emptied title stays in the field and out of the draft: a page cannot be saved without one. */
  const [blankTitle, setBlankTitle] = React.useState<string | null>(null);

  /**
   * Set or clear one search setting. Cleared means absent, which is what "not set" looks like stored.
   * @param field - The setting
   * @param value - Its value; empty or false clears it
   */
  const setSeo = (field: keyof PageDetails['seo'], value: string | boolean): void => {
    const seo = { ...page.seo, [field]: value };
    if (!value) delete seo[field];
    onChange({ seo }, `seo.${field}`);
  };

  return (
    <>
      <div className={styles.railGroup}>
        <Input
          label="Page title"
          size="sm"
          required
          maxLength={200}
          value={blankTitle ?? page.title}
          error={blankTitle === null ? undefined : 'A page needs a title. Yours is unchanged so far.'}
          onChange={(event) => {
            const title = event.currentTarget.value;
            setBlankTitle(title.trim() ? null : title);
            if (title.trim()) onChange({ title }, 'title');
          }}
          onBlur={() => {
            setBlankTitle(null);
            if (page.title !== page.title.trim()) onChange({ title: page.title.trim() }, 'title');
          }}
        />
        <p className={styles.railHint}>
          The address stays <code>/pages/{page.slug}</code>, so links to this page keep working.
        </p>
      </div>

      <div className={styles.railGroup}>
        <span className={styles.railLabel}>Search engines</span>
        <Input
          label="Search title"
          hint="Shown as the headline in search results. Left empty, your page title and shop name are used."
          size="sm"
          maxLength={200}
          value={page.seo.metaTitle ?? ''}
          onChange={(event) => setSeo('metaTitle', event.currentTarget.value)}
        />
        <Textarea
          label="Search description"
          hint="One or two sentences under the headline."
          rows={3}
          maxLength={500}
          value={page.seo.metaDescription ?? ''}
          onChange={(event) => setSeo('metaDescription', event.currentTarget.value)}
        />
        <Switch
          label="Hide from search engines"
          hint="For thank-you and campaign pages you only link to yourself."
          checked={page.seo.noindex ?? false}
          onChange={(event) => setSeo('noindex', event.currentTarget.checked)}
        />
      </div>
    </>
  );
}
