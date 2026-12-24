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
      <rect className={styles.thumbInk} x="8" y="24" width="38" height="7" rx="2" />
      <rect className={styles.thumbInk} x="8" y="35" width="24" height="7" rx="2" />
      <rect className={styles.thumbLine} x="8" y="48" width="32" height="3" rx="1.5" />
      <rect className={styles.thumbPicture} x="56" y="0" width="64" height="63" />
      <circle className={styles.thumbSheet} cx="102" cy="16" r="6" />
      <path className={styles.thumbHill} d="M56 63V48l20-18 18 18 10-9 16 14v10z" />
    </>
  ),
  products: (
    <>
      <rect className={styles.thumbInk} x="8" y="24" width="38" height="7" rx="2" />
      <rect className={styles.thumbInk} x="8" y="35" width="24" height="7" rx="2" />
      <rect className={styles.thumbLine} x="8" y="48" width="32" height="3" rx="1.5" />
      <rect className={styles.thumbPicture} x="56" y="0" width="40" height="63" />
      <rect className={styles.thumbPicture} x="98" y="0" width="22" height="30.5" />
      <rect className={styles.thumbPicture} x="98" y="32.5" width="22" height="30.5" />
    </>
  ),
  poster: (
    <>
      <rect className={styles.thumbInk} x="8" y="20" width="58" height="9" rx="2" />
      <rect className={styles.thumbInk} x="8" y="33" width="40" height="9" rx="2" />
      <rect className={styles.thumbLine} x="8" y="48" width="46" height="3" rx="1.5" />
      <rect className={styles.thumbPicture} x="78" y="0" width="42" height="63" />
      <path className={styles.thumbInk} d="M89 45l8-27h4l8 27h-5l-1.6-6h-6.8L94 45zm7.8-10.5h4.4L99 26z" />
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
