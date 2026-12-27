import type * as React from 'react';
import Image from '@/components/ui/Image';

import { toParagraphs } from '@/app/store/_lib/html';
import { bool, imageSrc, pick, str } from '@/app/store/_lib/settings';
import { resolveStoreHref } from '@/app/store/_lib/present';

import { Pill, StoreLinkButton, cx } from '../ui';
import { cardLook } from '../ui/cards';
import ui from '../ui/StoreUI.module.css';
import { SectionBand, SectionTitle } from './SectionBand';
import type { SectionProps } from './types';
import styles from './Sections.module.css';

/** Aspect ratios for the image half. */
const RATIO: Record<string, string> = {
  square: '1 / 1',
  portrait: '3 / 4',
  landscape: '4 / 3',
  wide: '16 / 9',
};

/**
 * A photograph beside a paragraph — the workhorse of a good home page.
 *
 * Without an image this becomes a plain copy block rather than a half-empty
 * two-column grid, and on a phone the image always moves above the text so the
 * heading is not pushed off the first screen.
 *
 * @param props - {@link SectionProps}
 * @returns The band, or null when there is no content
 */
export function ImageWithText({ section, ctx }: SectionProps) {
  const { settings } = section;
  const heading = str(settings, 'heading');
  const body = str(settings, 'body');
  const image = imageSrc(settings, 'image');
  if (!heading && !body && !image) return null;

  const { storeSlug } = ctx.store;
  const tagline = str(settings, 'tagline');
  // On a card the line over the heading labels the card, so it sits above it.
  const kicker = str(settings, 'kicker');
  const badge = str(settings, 'badge');
  const ctaLabel = str(settings, 'ctaLabel');
  const secondaryLabel = str(settings, 'secondaryLabel');
  const imageSide = pick(settings, 'imageSide', ['left', 'right'] as const, 'left');
  const ratio = RATIO[pick(settings, 'imageRatio', ['square', 'portrait', 'landscape', 'wide'] as const, 'landscape')];
  const look = bool(settings, 'boxed') ? cardLook(ctx.theme, settings) : null;

  const copy = (
    <div className={styles.splitCopy}>
      <SectionTitle settings={look && kicker ? { ...settings, kicker: '', titleRule: false } : settings} heading={heading} />
      {tagline ? <p className={ui.tagline}>{tagline}</p> : null}
      {body ? (
        <div className={styles.prose}>
          {toParagraphs(body).map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </div>
      ) : null}
      {ctaLabel && !secondaryLabel ? (
        <StoreLinkButton href={resolveStoreHref(storeSlug, str(settings, 'ctaHref'))}>
          {ctaLabel}
        </StoreLinkButton>
      ) : null}
      {secondaryLabel ? (
        <div className={styles.heroActions}>
          {ctaLabel ? (
            <StoreLinkButton href={resolveStoreHref(storeSlug, str(settings, 'ctaHref'))}>
              {ctaLabel}
            </StoreLinkButton>
          ) : null}
          <StoreLinkButton
            href={resolveStoreHref(storeSlug, str(settings, 'secondaryHref'))}
            variant="secondary"
          >
            {secondaryLabel}
          </StoreLinkButton>
        </div>
      ) : null}
    </div>
  );

  return (
    <SectionBand section={section} ctx={ctx} width={image ? 'default' : 'narrow'}>
      {look && kicker ? (
        <p className={cx(ui.eyebrow, styles.cardKicker, bool(settings, 'titleRule') && styles.cardKickerRule)}>
          {kicker}
        </p>
      ) : null}
      <div {...look} className={look ? cx(styles.splitCard, look.className) : undefined}>
        {image ? (
          <div className={cx(styles.split, imageSide === 'right' && styles.splitImageRight)}>
            <div
              className={styles.splitMedia}
              style={{ '--_ratio': ratio } as React.CSSProperties}
              data-frame={ctx.theme.productCard.imageFrame}
            >
              <Image
                src={image}
                alt={str(settings, 'imageAlt')}
                fill
                sizes="(max-width: 860px) 100vw, 50vw"
              />
              {badge ? (
                <span className={styles.splitBadge}>
                  <Pill brand look={ctx.theme.productCard.badgeStyle}>
                    {badge}
                  </Pill>
                </span>
              ) : null}
            </div>
            {copy}
          </div>
        ) : (
          copy
        )}
      </div>
    </SectionBand>
  );
}
