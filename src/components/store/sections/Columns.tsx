import type * as React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { IconArrowRight } from '@tabler/icons-react';

import { imageSrc, list, num, pick, str } from '@/app/store/_lib/settings';
import { resolveStoreHref } from '@/app/store/_lib/present';

import { cx } from '../ui';
import { cardLook } from '../ui/cards';
import { Placeholder } from './Placeholder';
import { SectionBand } from './SectionBand';
import type { SectionProps } from './types';
import { ICONS } from './ValueProps';
import styles from './Columns.module.css';

/**
 * Side-by-side blocks, each with any of a picture, an icon, a heading, words and a link.
 *
 * @param props - {@link SectionProps}
 * @returns The band, or null when every column is empty
 */
export function Columns({ section, ctx }: SectionProps) {
  const { settings } = section;
  const items = list(settings, 'items', 8)
    .map((item) => {
      const icon = str(item, 'icon');
      return {
        image: imageSrc(item, 'image'),
        alt: str(item, 'alt'),
        Icon: Object.prototype.hasOwnProperty.call(ICONS, icon) ? ICONS[icon] : null,
        title: str(item, 'title'),
        body: str(item, 'body'),
        linkLabel: str(item, 'linkLabel'),
        href: str(item, 'href'),
      };
    })
    .filter((item) => item.image || item.title || item.body || item.linkLabel);
  if (items.length === 0) return null;

  const columns = Math.min(num(settings, 'columns', 3, 2, 4), Math.max(items.length, 2));
  const centered = pick(settings, 'align', ['left', 'center'] as const, 'left') === 'center';
  const shape = pick(settings, 'imageShape', ['landscape', 'square', 'portrait', 'circle'] as const, 'landscape');
  const look = cardLook(ctx.theme, settings, { open: true });
  // A set made of icons is not asking for pictures, so the preview offers none.
  const pictured =
    items.some((item) => item.image) || (ctx.isPreview && items.every((item) => !item.Icon));

  return (
    <SectionBand section={section} ctx={ctx} title={{ heading: str(settings, 'heading'), align: 'center' }}>
      <div
        className={cx(styles.columns, centered && styles.centered)}
        style={{ '--_cols': columns } as React.CSSProperties}
      >
        {items.map(({ image, alt, Icon, title, body, linkLabel, href }, index) => (
          <div key={index} {...look} className={cx(styles.column, look.className)}>
            {pictured && (image || ctx.isPreview) ? (
              <div className={cx(styles.media, styles[shape])}>
                {image ? (
                  <Image
                    src={image}
                    alt={alt}
                    fill
                    sizes={`(max-width: 639px) 100vw, (max-width: 899px) 50vw, ${Math.round(100 / columns)}vw`}
                    unoptimized={image.startsWith('/') && image.includes('?')}
                  />
                ) : (
                  <Placeholder label="Add a picture" />
                )}
              </div>
            ) : null}
            {Icon ? (
              <span className={styles.icon} aria-hidden="true">
                <Icon size={28} />
              </span>
            ) : null}
            {title ? <h3 className={styles.title}>{title}</h3> : null}
            {body ? <p className={styles.body}>{body}</p> : null}
            {linkLabel ? (
              <Link className={styles.link} href={resolveStoreHref(ctx.store.storeSlug, href)}>
                <span>{linkLabel}</span>
                <IconArrowRight size={16} aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        ))}
      </div>
    </SectionBand>
  );
}
