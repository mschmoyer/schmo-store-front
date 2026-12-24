import type * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';

import { imageSrc, list, num, pick, str } from '@/app/store/_lib/settings';
import { resolveStoreHref } from '@/app/store/_lib/present';

import { cx } from '../ui';
import { cardLook } from '../ui/cards';
import { Placeholder } from './Placeholder';
import { SectionBand } from './SectionBand';
import type { SectionProps } from './types';
import styles from './Gallery.module.css';

const RATIO = { original: '', square: '1 / 1', portrait: '3 / 4', landscape: '4 / 3' };
const GAP = { none: '0px', small: 'var(--st-space-2)', medium: 'var(--st-space-4)', large: 'var(--st-space-6)' };
/** Stand-in shapes, so an empty masonry wall still looks like one. */
const UNEVEN = ['3 / 4', '1 / 1', '4 / 3', '4 / 5'];

/**
 * A set of pictures: a grid, a masonry wall, or a strip that scrolls sideways.
 *
 * @param props - {@link SectionProps}
 * @returns The band, or null when there is no picture to show
 */
export function Gallery({ section, ctx }: SectionProps) {
  const { settings } = section;
  const items = list(settings, 'images', 24)
    .map((item) => ({
      src: imageSrc(item, 'image'),
      alt: str(item, 'alt'),
      caption: str(item, 'caption'),
      href: str(item, 'href'),
    }))
    .filter((item) => item.src || ctx.isPreview);
  if (items.length === 0) return null;

  const layout = pick(settings, 'layout', ['grid', 'masonry', 'strip'] as const, 'grid');
  const columns = num(settings, 'columns', 3, 2, 5);
  const shape = pick(settings, 'shape', ['original', 'square', 'portrait', 'landscape'] as const, 'square');
  const gap = pick(settings, 'gap', ['none', 'small', 'medium', 'large'] as const, 'medium');
  const ratio = layout === 'masonry' ? '' : RATIO[shape];
  const heading = str(settings, 'heading');
  const look = cardLook(ctx.theme, settings, { open: true });
  const share = Math.round(100 / columns);
  const sizes =
    layout === 'strip'
      ? `(max-width: 767px) 80vw, ${Math.max(share, 30)}vw`
      : `(max-width: 767px) 50vw, (max-width: 1023px) 34vw, ${share}vw`;

  const figures = items.map((item, index) => {
    const picture = (
      <span
        className={cx(styles.frame, !ratio && item.src && styles.natural)}
        style={
          ratio || !item.src
            ? ({ '--_ratio': ratio || UNEVEN[index % UNEVEN.length] } as React.CSSProperties)
            : undefined
        }
      >
        {item.src ? (
          <Image
            src={item.src}
            alt={item.alt}
            {...(ratio ? { fill: true } : { width: 800, height: 800 })}
            sizes={sizes}
            unoptimized={item.src.startsWith('/') && item.src.includes('?')}
          />
        ) : (
          <Placeholder label="Add a picture" />
        )}
      </span>
    );

    return (
      <li key={index} className={styles.item}>
        <figure {...look} className={cx(styles.figure, look.className)}>
          {item.href ? (
            <Link
              className={styles.link}
              href={resolveStoreHref(ctx.store.storeSlug, item.href)}
              // A link needs a name even when its picture is left undescribed.
              aria-label={item.alt ? undefined : item.caption || `Image ${index + 1}`}
            >
              {picture}
            </Link>
          ) : (
            picture
          )}
          {item.caption ? <figcaption className={styles.caption}>{item.caption}</figcaption> : null}
        </figure>
      </li>
    );
  });

  const grid = (
    <ul
      className={cx(styles.list, styles[layout])}
      data-columns={columns}
      style={{ '--_cols': columns, '--_gap': GAP[gap] } as React.CSSProperties}
    >
      {figures}
    </ul>
  );

  return (
    <SectionBand section={section} ctx={ctx} title={{ heading, align: 'center' }}>
      {layout === 'strip' ? (
        // Focusable, so the arrow keys can scroll it.
        <div className={styles.rail} role="region" aria-label={heading || 'Gallery'} tabIndex={0}>
          {grid}
        </div>
      ) : (
        grid
      )}
    </SectionBand>
  );
}
