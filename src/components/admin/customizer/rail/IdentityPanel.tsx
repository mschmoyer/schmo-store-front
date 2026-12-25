'use client';

/**
 * Logo, browser tab and home-screen icon.
 *
 * The preview is a page, so it cannot show a tab or a phone. This draws both, from the same
 * `shopIcons` and `shopTitle` the shop's own `<head>` is built from.
 */

import * as React from 'react';

import { shopIcons, shopTitle, type ResolvedTheme } from '@/lib/storefront-theme';

import { ThemeFieldsPanel, type ThemeFieldsPanelProps } from './ThemeFieldsPanel';
import { LOGO_FIELDS, TAB_FIELDS } from './themeSchema';
import railStyles from '../Customizer.module.css';
import styles from './identity.module.css';

export interface IdentityPanelProps extends Omit<ThemeFieldsPanelProps, 'fields'> {
  storeName: string;
  /** What the tab says until the merchant writes a title. */
  defaultTitle: string;
}

/**
 * The shop identity panel.
 * @param props - {@link IdentityPanelProps}
 * @returns The logo settings, a sample tab and home screen with their settings, and the way to the link preview
 */
export function IdentityPanel({
  storeName,
  defaultTitle,
  ...panel
}: IdentityPanelProps): React.ReactElement {
  const theme = panel.resolved as unknown as ResolvedTheme;
  const icons = shopIcons(theme, storeName);

  return (
    <>
      <div className={railStyles.railGroup}>
        <ThemeFieldsPanel {...panel} fields={LOGO_FIELDS} />
      </div>
      <div className={railStyles.railGroup}>
        <div className={styles.sample} role="img" aria-label="How your shop looks in a browser tab and on a phone">
          <span className={styles.tab} data-testid="sample-tab">
            {/* The size the browser asks for, so what blurs here blurs there. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={icons.tab} alt="" className={styles.tabIcon} />
            <span className={styles.tabTitle}>{shopTitle(theme, defaultTitle)}</span>
          </span>
          <span className={styles.app} data-testid="sample-app">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={icons.home} alt="" className={styles.appIcon} />
            <span className={styles.appName}>{storeName}</span>
          </span>
        </div>
        <ThemeFieldsPanel {...panel} fields={TAB_FIELDS} />
      </div>
      <div className={railStyles.railGroup}>
        <p className={railStyles.railHint}>
          Links to your shop show a picture made from your published design.{' '}
          <a href="/admin/link-preview">See or change your link preview</a>
        </p>
      </div>
    </>
  );
}
