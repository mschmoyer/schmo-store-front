import type { CSSProperties, ReactNode } from 'react';
import Image from 'next/image';

import { bool, imageSrc, num, pick, str } from '@/app/store/_lib/settings';
import {
  imageBehind,
  pageBackground,
  surfaceGround,
  surfaceTokens,
  type GroundId,
  type PageBackground,
  type PageBackgroundFocus,
  type ResolvedTheme,
  type SectionType,
} from '@/lib/storefront-theme';
import {
  SectionHeading,
  StoreContainer,
  TitleLine,
  cx,
  titleSizeClass,
  type StoreBandProps,
  type TitleSize,
} from '@/components/store/ui';
import {
  FOCUS_POSITION,
  cssImage,
  pageBackgroundLayers,
  surfaceDeclarations,
} from '@/components/store/theme/vars';
import ui from '@/components/store/ui/StoreUI.module.css';

import styles from './SectionBand.module.css';
import type { SectionProps } from './types';

type Settings = Record<string, unknown>;
type Tone = NonNullable<StoreBandProps['tone']>;

const SPACES = ['default', 'none', 'small', 'medium', 'large'] as const;
const EDGES = ['none', 'line', 'slant', 'wave', 'zigzag', 'torn'] as const;
const WIDTHS = ['default', 'narrow', 'normal', 'wide', 'full'] as const;
const WIDTH = {
  default: undefined,
  narrow: 'narrow',
  normal: 'default',
  wide: 'wide',
  full: 'default',
} as const;
const FOCUS: readonly PageBackgroundFocus[] = ['center', 'top', 'bottom', 'left', 'right'];

const TONE_CLASS: Record<Tone, string> = {
  surface: ui.bandSurface,
  sunken: ui.bandSunken,
  raised: ui.bandRaised,
  brand: ui.bandBrand,
};

const TOP = {
  default: undefined,
  none: styles.topNone,
  small: styles.topSmall,
  medium: styles.topMedium,
  large: styles.topLarge,
};
const BOTTOM = {
  default: undefined,
  none: styles.bottomNone,
  small: styles.bottomSmall,
  medium: styles.bottomMedium,
  large: styles.bottomLarge,
};

/**
 * The spacing and bottom edge a merchant chose, for a band that composes itself (the hero).
 *
 * @param settings - The section's settings
 * @returns Class names, and an attribute the edge styles hang on
 */
export function bandFrame(settings: Settings): { className: string; 'data-edge'?: string } {
  const edge = pick(settings, 'edge', EDGES, 'none');
  return {
    className: cx(
      TOP[pick(settings, 'spaceTop', SPACES, 'default')],
      BOTTOM[pick(settings, 'spaceBottom', SPACES, 'default')],
      edge !== 'none' && styles.edge,
    ),
    ...(edge === 'none' ? {} : { 'data-edge': edge }),
  };
}

const STICKER_SIZE = { small: '96px', medium: '160px', large: '240px' };
/** How wide the words are in sections that keep well inside the container, when they are centred. */
const NARROW_CONTENT: Partial<Record<SectionType, string>> = {
  faq: '828px',
  newsletter: '668px',
  countdown: '828px',
};

/**
 * Whether a merchant hung a picture in the margin of a section.
 *
 * @param settings - The section's settings
 * @returns The class the section needs, or undefined
 */
export function stickerClass(settings: Settings): string | undefined {
  return imageSrc(settings, 'sticker') ? styles.stickered : undefined;
}

/**
 * The merchant's own cut-out, in the empty margin beside a section's content.
 *
 * Decoration only: behind everything, hidden from assistive technology, and gone where the margin
 * is too narrow to hold it. The section needs {@link stickerClass}.
 *
 * @param props.settings - The section's settings
 * @param props.measure - Width of the section's content, as a CSS length
 * @returns The picture, or null
 */
export function Sticker({
  settings,
  measure = 'var(--st-container)',
}: {
  settings: Settings;
  measure?: string;
}) {
  const src = imageSrc(settings, 'sticker');
  if (!src) return null;
  const size = STICKER_SIZE[pick(settings, 'stickerSize', ['small', 'medium', 'large'] as const, 'medium')];
  const left = pick(settings, 'stickerSide', ['left', 'right'] as const, 'right') === 'left';
  return (
    <Image
      src={src}
      alt=""
      aria-hidden="true"
      width={480}
      height={480}
      sizes={size}
      unoptimized={src.startsWith('/') && src.includes('?')}
      className={cx(styles.sticker, left ? styles.stickerLeft : styles.stickerRight)}
      style={{ '--_size': size, '--_measure': measure } as CSSProperties}
    />
  );
}

/**
 * The ground a section sits on: the merchant's choice, or the tone the section was designed with.
 *
 * @param theme - The resolved theme
 * @param settings - The section's settings
 * @param tone - The section's own tone
 * @returns The original tone when nothing was chosen, and the surface when one was
 */
function groundOf(
  theme: ResolvedTheme,
  settings: Settings,
  tone: Tone,
): { tone: Tone | null; ground: GroundId } {
  const asked = str(settings, 'tone', 'default');
  // `background` is the older field newsletter and countdown keep; its new values are surfaces.
  const chosen = asked === 'default' ? str(settings, 'background') : asked;
  if (chosen === 'sunken') return { tone: 'sunken', ground: 'page' };
  if (chosen === 'page' || chosen === 'surface') return { tone: 'surface', ground: 'page' };
  if (asked === 'default' && chosen === 'brand') return { tone: 'brand', ground: 'brand' };
  if (chosen === 'card' || chosen === 'brand' || chosen === 'one' || chosen === 'two') {
    if (surfaceGround(theme, chosen)) return { tone: null, ground: chosen };
  }
  return { tone, ground: tone === 'brand' ? 'brand' : 'page' };
}

/**
 * The image behind a section, with its veil raised until text reads.
 *
 * @param theme - The resolved theme
 * @param settings - The section's settings
 * @param ground - The section's ground
 * @returns The image, or null
 */
function bandImage(
  theme: ResolvedTheme,
  settings: Settings,
  ground: GroundId,
): PageBackground | null {
  const fit = pick(settings, 'bandImageFit', ['none', 'cover', 'tile'] as const, 'none');
  const color = surfaceGround(theme, ground);
  if (fit === 'none' || !color) return null;
  return imageBehind(
    {
      image: imageSrc(settings, 'bandImage'),
      fit,
      focus: pick(settings, 'bandImageFocus', FOCUS, 'center'),
      tileSize: 320,
      veil: num(settings, 'bandVeil', 60, 0, 95),
    },
    color,
  );
}

export interface SectionBandProps extends SectionProps {
  /** The ground this section sits on unless the merchant chose another. @default 'surface' */
  tone?: Tone;
  tight?: boolean;
  width?: 'narrow' | 'default' | 'wide';
  /** The heading block. Leave out for a section that places its own with {@link SectionTitle}. */
  title?: {
    heading?: string;
    subheading?: string;
    align?: 'left' | 'center';
    action?: ReactNode;
  };
  children: ReactNode;
}

/**
 * The frame every section below the hero is drawn in.
 *
 * It reads the settings all sections share (colour, spacing, width, heading, image behind, bottom
 * edge), so a new section type gets the lot by rendering its content in here. With those settings
 * at their defaults it draws exactly what the section drew before they existed.
 *
 * @param props - {@link SectionBandProps}
 * @returns A full-width band holding the section's content
 */
export function SectionBand({
  section,
  ctx,
  tone = 'surface',
  tight = false,
  width = 'default',
  title,
  children,
}: SectionBandProps) {
  const { settings } = section;
  const { theme } = ctx;

  const { tone: ownTone, ground } = groundOf(theme, settings, tone);
  const image = bandImage(theme, settings, ground);
  const tokens = image ? surfaceTokens(theme, ground, image) : null;
  const { className, ...frame } = bandFrame(settings);

  const asked = pick(settings, 'bandWidth', WIDTHS, 'default');
  const heading = title ? (
    <SectionHeading
      {...title}
      {...headingLook(settings)}
      align={titleAlign(settings, title.align)}
      subheading={title.subheading || str(settings, 'intro')}
    />
  ) : null;

  const centred = titleAlign(settings, title?.align ?? 'center') === 'center';
  const measure = {
    narrow: '720px',
    default: (centred && NARROW_CONTENT[section.type]) || 'var(--st-container)',
    wide: 'calc(var(--st-container) + 240px)',
  }[WIDTH[asked] ?? width];

  // Shows the page's own image, so a shaped edge above it cannot rely on this band's colour.
  const clear = ownTone === 'surface' && !image && pageBackground(theme) !== null;

  const surface = tokens && ground === 'page' ? 'image' : ownTone ? undefined : ground;

  return (
    <section
      className={cx(
        ui.band,
        tight && ui.bandTight,
        ownTone ? TONE_CLASS[ownTone] : styles.surface,
        image && styles.withImage,
        clear && styles.clear,
        asked !== 'full' && stickerClass(settings),
        className,
      )}
      data-surface={surface}
      style={tokens ? (surfaceDeclarations(theme, tokens, image) as CSSProperties) : undefined}
      {...frame}
    >
      {image?.fit === 'cover' ? (
        <span
          className={styles.image}
          aria-hidden="true"
          style={{ '--_veil': image.veil, '--_focus': FOCUS_POSITION[image.focus] } as CSSProperties}
        >
          <Image
            src={image.src}
            alt=""
            fill
            sizes="100vw"
            unoptimized={image.src.startsWith('/') && image.src.includes('?')}
          />
          <span className={styles.veil} />
        </span>
      ) : null}
      {image?.fit === 'tile' ? (
        <span
          className={cx(styles.image, styles.pattern)}
          aria-hidden="true"
          style={
            {
              '--_pattern': pageBackgroundLayers(
                image,
                cssImage(image.src, image.tileSize * 2),
                `color-mix(in srgb, var(--st-surface) ${Math.round(image.veil * 100)}%, transparent)`,
                'var(--st-surface)',
              ),
            } as CSSProperties
          }
        />
      ) : null}
      {asked === 'full' ? null : <Sticker settings={settings} measure={measure} />}
      <StoreContainer
        width={WIDTH[asked] ?? width}
        className={asked === 'full' ? styles.full : undefined}
      >
        {heading}
        {children}
      </StoreContainer>
    </section>
  );
}

/**
 * The heading alignment to use.
 * @param settings - The section's settings
 * @param own - The section's own alignment
 * @returns The merchant's choice, or the section's
 */
export function titleAlign(settings: Settings, own: 'left' | 'center' = 'left'): 'left' | 'center' {
  const asked = pick(settings, 'titleAlign', ['default', 'left', 'center'] as const, 'default');
  return asked === 'default' ? own : asked;
}

/**
 * The shared heading settings as props for `SectionHeading`.
 * @param settings - The section's settings
 * @returns Eyebrow, size and rule
 */
export function headingLook(settings: Settings): {
  eyebrow: string;
  size: TitleSize;
  rule: boolean;
} {
  return {
    eyebrow: str(settings, 'kicker'),
    size: pick(settings, 'titleSize', ['default', 'small', 'large', 'display'] as const, 'default'),
    rule: bool(settings, 'titleRule'),
  };
}

/**
 * The heading of a section that lays out its own words, such as an image beside text.
 *
 * @param props.settings - The section's settings
 * @param props.heading - The heading text
 * @param props.align - How the section aligns it, for the line beside it
 * @returns The eyebrow, the heading and the intro line, or nothing
 */
export function SectionTitle({
  settings,
  heading,
  align = 'left',
}: {
  settings: Settings;
  heading: string;
  align?: 'left' | 'center';
}) {
  const { eyebrow, size, rule } = headingLook(settings);
  const intro = str(settings, 'intro');
  return (
    <>
      {eyebrow ? <span className={ui.eyebrow}>{eyebrow}</span> : null}
      {heading ? (
        <TitleLine rule={rule} align={align}>
          <h2 className={titleSizeClass(size)}>{heading}</h2>
        </TitleLine>
      ) : null}
      {intro ? <p className={ui.sectionSub}>{intro}</p> : null}
    </>
  );
}
