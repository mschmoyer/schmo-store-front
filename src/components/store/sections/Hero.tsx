import type * as React from 'react';
import Image, { getImageProps } from 'next/image';

import { imageSrc, num, pick, str } from '@/app/store/_lib/settings';
import { resolveStoreHref } from '@/app/store/_lib/present';
import { pageBackground, presetSectionDefault, usableGround } from '@/lib/storefront-theme';

import { StoreBand, StoreContainer, StoreLinkButton, cx, storeUi } from '../ui';
import { Sticker, bandFrame, stickerClass } from './SectionBand';
import frameStyles from './SectionBand.module.css';
import type { SectionProps } from './types';
import styles from './Sections.module.css';

/**
 * Minimum dimming on an overlay hero, as a percentage.
 *
 * A floor, not a clamp. Text over a photograph is the one place in the
 * storefront where the ground is unknowable at build time, so the scrim has to
 * be dark enough that the worst case — light copy over a white product shot —
 * is still legible. 55% of the palette's overlay tint takes a pure-white image
 * to roughly 5:1 against the light ink `Sections.module.css` pairs with it. A
 * merchant can dim further; they cannot dim below readable.
 */
const OVERLAY_SCRIM_FLOOR = 55;

const LAYOUTS = ['split', 'overlay', 'panel', 'text-only'] as const;

/**
 * Read a hero string setting, but only when the merchant actually wrote it.
 *
 * Three sources want to fill the headline, and they rank in this order:
 *
 *  1. what the merchant typed into the customizer;
 *  2. the shop's own `hero_title` / `hero_description`, which is also copy they
 *     wrote, just in store settings rather than in the section editor;
 *  3. the preset's placeholder.
 *
 * A preset ships real copy so a brand-new shop looks designed, but that copy is
 * written for a *vertical*, not for this shop. If the value still matches the
 * preset's default it has not been touched, so it yields to the merchant's own
 * words and only wins when there are none.
 *
 * @param settings - The hero section's settings
 * @param key - `heading` or `subheading`
 * @param ctx - Section context, for the active preset id
 * @returns The merchant's own copy, or an empty string
 */
function merchantCopy(
  settings: Record<string, unknown>,
  key: 'heading' | 'subheading',
  ctx: SectionProps['ctx'],
): string {
  const value = str(settings, key);
  if (!value) return '';
  return value === presetSectionDefault(ctx.theme.preset, 'hero', key).trim() ? '' : value;
}

const FOCUS_CLASS = {
  // What `object-fit` does anyway.
  center: undefined,
  top: styles.focusTop,
  bottom: styles.focusBottom,
  left: styles.focusLeft,
  right: styles.focusRight,
};

/**
 * Length of the longest run a browser cannot wrap, so an oversized headline can
 * be capped before a word outgrows its column.
 * @param text - The headline
 * @returns Letters in the longest word, at least 1
 */
function longestWord(text: string): number {
  return Math.max(1, ...text.split(/[\s-]+/).map((word) => [...word].length));
}

/**
 * The hero photograph, with a different crop for phones when the merchant chose one.
 *
 * A `<picture>`, so a phone downloads only the image it shows.
 *
 * @param props.src - The image
 * @param props.phoneSrc - The image for narrow screens, or empty
 * @param props.alt - What it shows; empty when it is decoration
 * @param props.sizes - Rendered width, for the image optimizer
 * @returns The image, filling its positioned parent
 */
function HeroImage({
  src,
  phoneSrc,
  alt,
  sizes,
}: {
  src: string;
  phoneSrc: string;
  alt: string;
  sizes: string;
}) {
  const shared = { alt, fill: true, sizes, priority: true, 'aria-hidden': alt ? undefined : true };
  if (!phoneSrc) return <Image {...shared} src={src} />;

  const { srcSet, src: phone } = getImageProps({ ...shared, src: phoneSrc }).props;
  const { props } = getImageProps({ ...shared, src });
  return (
    <picture>
      <source media="(max-width: 767.98px)" srcSet={srcSet ?? phone} sizes="100vw" />
      <img {...props} alt={alt} />
    </picture>
  );
}

/**
 * The hero section.
 *
 * Four layouts, all from the merchant's settings:
 *
 *  - `split` — copy beside a photograph, stacking to copy-under-image on a
 *    phone (the image moves *above* the copy, because a headline pushed below
 *    the fold by a tall image is a worse first screen than the reverse).
 *  - `overlay` — copy over the photograph, with a dimming scrim whose opacity
 *    the merchant controls, so text stays readable over a busy image.
 *  - `panel` — copy on a solid panel overlapping the photograph, so neither the
 *    picture nor the text gives anything up for the other.
 *  - `text-only` — no image at all.
 *
 * When a layout wants an image and none is set, it degrades to `text-only`
 * rather than reserving an empty grey rectangle.
 *
 * `width`, `background`, `headingSize`, `imageFrame`, `imageFocus` and
 * `overlayStyle` only ever **add** classes. At their defaults the markup is
 * exactly what it was before they existed, which is what keeps a published shop
 * unchanged; `Hero.test.tsx` holds that.
 *
 * The headline is the page's `h1`. Hero copy falls back to the store's own
 * `hero_title` / `hero_description`, and the art falls back to the store's
 * `hero_image_url`, so a merchant who has never opened the customizer still
 * gets their real words and their real photograph rather than a text-only
 * band with half the first screen empty.
 *
 * @param props - {@link SectionProps}
 * @returns The hero band
 */
export function Hero({ section, ctx }: SectionProps) {
  const { settings } = section;
  const { store } = ctx;

  const eyebrow = str(settings, 'eyebrow');
  const heading = merchantCopy(settings, 'heading', ctx) || store.heroTitle || store.storeName;
  const subheading =
    merchantCopy(settings, 'subheading', ctx) ||
    store.heroDescription ||
    store.storeDescription ||
    '';

  const accentEyebrow = str(settings, 'eyebrowStyle') === 'accent';
  const headingArt = imageSrc(settings, 'headingImage');
  const Heading = ctx.leadId === undefined || ctx.leadId === section.id ? 'h1' : 'h2';

  const primaryLabel = str(settings, 'primaryLabel', 'Shop all');
  const primaryHref = resolveStoreHref(store.storeSlug, str(settings, 'primaryHref', '/products'));
  const secondaryLabel = str(settings, 'secondaryLabel');
  const secondaryHref = secondaryLabel
    ? resolveStoreHref(store.storeSlug, str(settings, 'secondaryHref'))
    : '';

  // The section's own image wins, but a merchant who set a hero photograph in
  // store settings should not have to re-enter it here — the same fallback the
  // headline and the lead already do, two lines up.
  const image = imageSrc(settings, 'image') || store.heroImageUrl || '';
  const requested = pick(settings, 'layout', LAYOUTS, 'split');
  const layout = image ? requested : 'text-only';
  const height = pick(settings, 'height', ['small', 'medium', 'large'] as const, 'medium');
  const align = pick(settings, 'align', ['left', 'center'] as const, 'left');
  const scrim =
    Math.max(num(settings, 'overlayOpacity', 35, 0, 80), OVERLAY_SCRIM_FLOOR) / 100;

  const full = pick(settings, 'width', ['contained', 'full'] as const, 'contained') === 'full';
  const ground = usableGround(
    ctx.theme,
    pick(settings, 'background', ['page', 'brand', 'card', 'one', 'two'] as const, 'page'),
    'page',
  );
  const brand = ground === 'brand';
  // Card and the merchant's own surfaces bring every ink with them; only the brand fill is inked here.
  const surface = ground === 'page' || brand ? undefined : ground;
  const headingSize = pick(
    settings,
    'headingSize',
    ['theme', 'large', 'display'] as const,
    'theme',
  );
  const cutout = pick(settings, 'imageFrame', ['framed', 'cutout'] as const, 'framed') === 'cutout';
  const fade = pick(settings, 'overlayStyle', ['even', 'fade'] as const, 'even') === 'fade';
  const focusClass =
    FOCUS_CLASS[
      pick(settings, 'imageFocus', ['center', 'top', 'bottom', 'left', 'right'] as const, 'center')
    ];

  // Which layouts put the copy on something other than the page. The plain
  // overlay keeps the ink rules it shipped with.
  const overlayInk = layout === 'overlay' && (full || brand || surface !== undefined || fade);
  const inked = overlayInk || (brand && layout !== 'overlay');

  const heightClass = {
    small: styles.heightSmall,
    medium: styles.heightMedium,
    large: styles.heightLarge,
  }[height];

  const copy = (
    <div
      className={cx(
        styles.heroCopy,
        align === 'center' && styles.heroCopyCenter,
        headingSize === 'large' && styles.heroLarge,
        headingSize === 'display' && styles.heroDisplay,
        inked && styles.heroInk,
      )}
      style={
        headingSize === 'theme'
          ? undefined
          : ({ '--_word': longestWord(heading) } as React.CSSProperties)
      }
    >
      {eyebrow ? (
        <span
          className={cx(
            accentEyebrow ? storeUi.tagline : storeUi.eyebrow,
            styles.heroEyebrow,
          )}
        >
          {eyebrow}
        </span>
      ) : null}
      <Heading className={styles.heroHeading}>
        {headingArt ? (
          <Image
            src={headingArt}
            alt={heading}
            width={1120}
            height={520}
            priority
            className={styles.heroArt}
          />
        ) : (
          heading
        )}
      </Heading>
      {subheading ? <p className={styles.heroLead}>{subheading}</p> : null}
      {primaryLabel || secondaryLabel ? (
        <div className={styles.heroActions}>
          {primaryLabel ? (
            <StoreLinkButton href={primaryHref} size="lg">
              {primaryLabel}
            </StoreLinkButton>
          ) : null}
          {secondaryLabel ? (
            <StoreLinkButton href={secondaryHref} size="lg" variant="secondary">
              {secondaryLabel}
            </StoreLinkButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  // Edge to edge, the art leaves the page container but the words stay on its
  // margins, so the headline still lines up with the header and what follows.
  const framed = (hero: React.ReactElement) =>
    full ? hero : <StoreContainer>{hero}</StoreContainer>;
  const words = full ? <StoreContainer>{copy}</StoreContainer> : copy;
  const { className: frameClass, ...frame } = bandFrame(settings);
  const band = {
    tone: 'surface' as const,
    className: cx(
      styles.hero,
      full && styles.heroFull,
      frameClass,
      pageBackground(ctx.theme) !== null && frameStyles.clear,
      !full && stickerClass(settings),
    ),
    ...frame,
  };
  const sticker = full ? null : <Sticker settings={settings} />;
  const photo = {
    src: image,
    phoneSrc: imageSrc(settings, 'phoneImage'),
    alt: str(settings, 'imageAlt'),
  };

  if (layout === 'overlay') {
    return (
      <StoreBand {...band} tight>
        {sticker}
        {framed(
          <div
            className={cx(
              styles.heroOverlay,
              heightClass,
              full && styles.heroOverlayFull,
              overlayInk && (brand || surface ? styles.heroOnTint : styles.heroOnShade),
              fade && styles.heroFade,
              fade && align === 'center' && styles.heroFadeUp,
            )}
            style={{ '--_scrim': scrim } as React.CSSProperties}
            data-surface={surface}
          >
            <div className={cx(styles.heroOverlayImage, focusClass)}>
              <HeroImage {...photo} sizes="100vw" />
            </div>
            {fade ? null : <div className={styles.heroScrim} aria-hidden="true" />}
            {words}
          </div>,
        )}
      </StoreBand>
    );
  }

  if (layout === 'text-only') {
    return (
      <StoreBand {...band} tight>
        {sticker}
        {framed(
          <div
            className={cx(
              styles.heroPlain,
              align === 'left' && styles.heroPlainStart,
              heightClass,
              full && styles.heroPlainFull,
              brand && styles.heroOnBrand,
              surface && styles.heroOnSurface,
            )}
            data-surface={surface}
          >
            {words}
          </div>,
        )}
      </StoreBand>
    );
  }

  if (layout === 'panel') {
    return (
      <StoreBand {...band} tight>
        {sticker}
        {framed(
          <div
            className={cx(
              styles.heroPanel,
              heightClass,
              full && styles.heroPanelFull,
              align === 'center' && styles.heroPanelCenter,
            )}
          >
            <div className={cx(styles.heroPanelMedia, focusClass)}>
              <HeroImage {...photo} sizes="(max-width: 860px) 100vw, 75vw" />
            </div>
            <div
              className={cx(styles.heroPanelBox, brand && styles.heroOnBrand)}
              data-surface={brand ? undefined : (surface ?? 'card')}
            >
              {copy}
            </div>
          </div>,
        )}
      </StoreBand>
    );
  }

  return (
    <StoreBand {...band}>
      {sticker}
      {framed(
        <div
          className={cx(
            styles.heroSplit,
            heightClass,
            full && styles.heroSplitFull,
            brand && styles.heroOnBrand,
            surface && styles.heroOnSurface,
            (brand || surface) && !full && styles.heroBlock,
          )}
          data-surface={surface}
        >
          {copy}
          <div className={cx(styles.heroMedia, cutout && styles.heroCutout, focusClass)}>
            <HeroImage {...photo} sizes="(max-width: 860px) 100vw, 50vw" />
          </div>
        </div>,
      )}
    </StoreBand>
  );
}
