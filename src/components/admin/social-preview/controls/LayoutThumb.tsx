import * as React from 'react';

import type { SocialPreviewSettings } from '@/lib/social-preview/settings';

import styles from './controls.module.css';

const DRAWINGS: Record<SocialPreviewSettings['layout'], React.ReactNode> = {
  auto: (
    <>
      <rect className={styles.thumbPicture} x="0" y="0" width="40" height="63" />
      <rect className={styles.thumbSheet} x="40" y="0" width="40" height="63" />
      <circle className={styles.thumbSheet} cx="14" cy="18" r="5" />
      <path className={styles.thumbHill} d="M0 63V46l14-13 14 14 12-10v26z" />
      <rect className={styles.thumbPicture} x="48" y="12" width="24" height="24" rx="3" />
      <rect className={styles.thumbLine} x="48" y="42" width="24" height="3" rx="1.5" />
      <rect className={styles.thumbInk} x="86" y="20" width="26" height="6" rx="2" />
      <rect className={styles.thumbInk} x="86" y="30" width="18" height="6" rx="2" />
      <rect className={styles.thumbLine} x="86" y="42" width="22" height="3" rx="1.5" />
      <path className={styles.thumbRule} d="M40 0v63M80 0v63" />
    </>
  ),
  photo: (
    <>
      <rect className={styles.thumbPicture} x="0" y="0" width="120" height="63" />
      <circle className={styles.thumbSheet} cx="92" cy="17" r="7" />
      <path className={styles.thumbHill} d="M0 63V48l30-20 26 20 24-16 40 24v7z" />
      <rect className={styles.thumbSheet} x="10" y="42" width="44" height="6" rx="2" />
      <rect className={styles.thumbSheet} x="10" y="52" width="28" height="3" rx="1.5" />
    </>
  ),
  products: (
    <>
      <rect className={styles.thumbInk} x="10" y="22" width="30" height="7" rx="2" />
      <rect className={styles.thumbInk} x="10" y="33" width="20" height="7" rx="2" />
      <rect className={styles.thumbLine} x="10" y="46" width="26" height="3" rx="1.5" />
      <rect className={styles.thumbPicture} x="48" y="16" width="19" height="31" rx="3" />
      <rect className={styles.thumbPicture} x="70" y="16" width="19" height="31" rx="3" />
      <rect className={styles.thumbPicture} x="92" y="16" width="19" height="31" rx="3" />
    </>
  ),
  poster: (
    <>
      <circle className={styles.thumbInk} cx="14" cy="12" r="4" />
      <rect className={styles.thumbInk} x="10" y="22" width="88" height="9" rx="2" />
      <rect className={styles.thumbInk} x="10" y="35" width="62" height="9" rx="2" />
      <rect className={styles.thumbLine} x="10" y="51" width="52" height="3" rx="1.5" />
    </>
  ),
};

/**
 * A small drawing of a layout, in the card's own proportions.
 *
 * @param props.layout - Which layout.
 * @returns The drawing. Decorative: the tile's label names it.
 */
export function LayoutThumb({
  layout,
}: {
  layout: SocialPreviewSettings['layout'];
}): React.ReactElement {
  return (
    <svg className={styles.layoutThumb} viewBox="0 0 120 63" aria-hidden="true">
      {DRAWINGS[layout]}
    </svg>
  );
}
