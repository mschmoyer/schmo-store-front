import type * as React from 'react';
import Link from 'next/link';

import { bool, imageSrc, list, str } from '@/app/store/_lib/settings';
import { resolveStoreHref } from '@/app/store/_lib/present';

import { cx } from '../ui';
import { SectionBand } from './SectionBand';
import type { SectionProps } from './types';
import styles from './Sections.module.css';
import motion from './LogoBar.module.css';

/**
 * A row of brand or partner logos.
 *
 * Entries may carry an image, a name, or both. A name-only entry renders as
 * set type rather than being dropped, which is what makes this section usable
 * by a merchant who has the brand list but not the asset files.
 *
 * With `scroll` on, the row moves. It pauses under a pointer or focus, stands still for anyone who
 * asked for less motion, and the second copy that makes the loop is hidden from assistive technology.
 *
 * @param props - {@link SectionProps}
 * @returns The band, or null when there are no logos
 */
export function LogoBar({ section, ctx }: SectionProps) {
  const { settings } = section;
  const logos = list(settings, 'logos', 16);
  if (logos.length === 0) return null;

  const grayscale = bool(settings, 'grayscale', true);

  const entries = logos
    .map((logo, index) => {
      const src = imageSrc(logo, 'image') || imageSrc(logo, 'src');
      const name =
        typeof logo.name === 'string'
          ? logo.name
          : typeof logo.alt === 'string'
            ? logo.alt
            : '';
      if (!src && !name) return null;

      const content = src ? (
        // Merchant-supplied logos have no known intrinsic size.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={name || ''} />
      ) : (
        <span className={styles.logoText}>{name}</span>
      );

      const href = typeof logo.href === 'string' && logo.href ? logo.href : '';

      return (
        <span key={index} className={styles.logo}>
          {href ? (
            <Link href={resolveStoreHref(ctx.store.storeSlug, href)}>{content}</Link>
          ) : (
            content
          )}
        </span>
      );
    })
    .filter(Boolean);

  if (entries.length === 0) return null;

  return (
    <SectionBand
      section={section}
      ctx={ctx}
      tight
      title={{ heading: str(settings, 'heading'), align: 'center' }}
    >
      {bool(settings, 'scroll') ? (
        <div
          className={cx(motion.marquee, grayscale && styles.logosMuted)}
          style={{ '--_duration': `${Math.max(entries.length, 5) * 4}s` } as React.CSSProperties}
          // Focusable, so a keyboard or a tap can stop it even when no logo is a link.
          tabIndex={0}
          role="group"
          aria-label={str(settings, 'heading') || 'Logos'}
        >
          <div className={motion.track}>{entries}</div>
          <div className={cx(motion.track, motion.copy)} aria-hidden="true" inert>
            {entries}
          </div>
        </div>
      ) : (
        <div className={cx(styles.logos, grayscale && styles.logosMuted)}>{entries}</div>
      )}
    </SectionBand>
  );
}
