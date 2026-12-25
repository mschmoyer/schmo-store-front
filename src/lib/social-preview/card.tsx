import type { ReactElement } from 'react';

import { getFont, type FontId } from '@/lib/storefront-theme';

import type { CardContent } from './content';
import { BODY_FONT, HEADING_FONT } from './fonts';
import type { CardImage } from './images';
import { SOCIAL_CARD } from './settings';

/**
 * Drawing a share card.
 *
 * This is markup for `next/og`, not for a browser: flexbox only, inline styles only, and every element
 * with more than one child must be a flex container. That is why it does not follow the house rule on
 * inline styles.
 *
 * Every layout is one idea: words on the left at a size that survives a thumbnail, the store's own
 * pictures bleeding off the right, and a strip of brand colour along the bottom so the card has an edge
 * in a white chat window.
 */

const { width: WIDTH, height: HEIGHT } = SOCIAL_CARD;

const STRIP = 16;
const PAD = 72;
const GAP = 12;
const PANEL_HEIGHT = HEIGHT - STRIP;

/** Where the picture side begins, by what is on it. */
const PANEL_WIDTH = { photo: 640, products: 640, poster: 420 } as const;

/** Largest a logo is drawn. */
export const LOGO_BOX = { width: 380, height: 104 } as const;

/** A place for one picture on the right-hand side. */
export interface Slot {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The loaded pictures. Any may be missing. */
export interface CardPictures {
  logo: CardImage | null;
  images: CardImage[];
}

/**
 * Where each picture goes, measured from the right-hand side's own corner.
 *
 * @param layout - The card's layout.
 * @param count - How many pictures there are.
 * @returns One slot per picture.
 */
export function pictureSlots(layout: CardContent['layout'], count: number): Slot[] {
  const width = PANEL_WIDTH[layout];
  if (layout === 'poster' || count === 0) return [];
  if (layout === 'photo' || count === 1) return [{ left: 0, top: 0, width, height: PANEL_HEIGHT }];

  const half = (width - GAP) / 2;
  if (count === 2) {
    // Offset, so that neither is cropped to a sliver: most product pictures are square.
    const height = Math.round(PANEL_HEIGHT * 0.74);
    return [
      { left: 0, top: 0, width: half, height },
      { left: half + GAP, top: PANEL_HEIGHT - height, width: half, height },
    ];
  }
  const tall = Math.round(width * 0.63);
  const small = { left: tall + GAP, width: width - tall - GAP, height: (PANEL_HEIGHT - GAP) / 2 };
  return [
    { left: 0, top: 0, width: tall, height: PANEL_HEIGHT },
    { ...small, top: 0 },
    { ...small, top: small.height + GAP },
  ];
}

/** Average letter width as a share of the type size, for bold faces. Errs wide. */
const LETTER = { sans: 0.59, display: 0.59, serif: 0.67, mono: 0.62, handwriting: 0.66 } as const;
/** Faces far narrower than their category, which would come out needlessly small. */
const NARROW: Partial<Record<FontId, number>> = { 'bebas-neue': 0.42, caveat: 0.47 };
/** How much wider capitals are. */
const CAPITALS = 1.18;

/**
 * The largest size at which a headline fits.
 *
 * The renderer cannot shrink text to fit, so the wrapping is worked out here first. It assumes wide
 * letters: a headline slightly small is better than one with its last word missing.
 *
 * @param text - The headline.
 * @param width - Room across.
 * @param height - Room down.
 * @param letter - Average letter width as a share of the size.
 * @returns A size in pixels.
 */
export function headlineSize(text: string, width: number, height: number, letter: number): number {
  const words = text.split(/\s+/).filter(Boolean);
  for (let size = 132; size > 40; size -= 4) {
    const perLine = Math.floor(width / (size * letter));
    if (words.some((word) => [...word].length > perLine)) continue;
    let lines = 1;
    let used = 0;
    for (const word of words) {
      const length = [...word].length;
      if (used > 0 && used + 1 + length > perLine) {
        lines += 1;
        used = length;
      } else {
        used += (used > 0 ? 1 : 0) + length;
      }
    }
    if (lines * size * 1.04 <= height) return size;
  }
  return 40;
}

/** The first letter of the store's name, very large, for a store with no pictures. */
function Initial({ content }: { content: CardContent }): ReactElement {
  const letter = [...(content.eyebrow || content.headline)][0]?.toLocaleUpperCase() ?? '';
  // Pen strokes lean and spread past the letter's own box, and would run off the card.
  const written = getFont(content.headingFont).category === 'handwriting';
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '100%',
        height: '100%',
        backgroundColor: content.palette.accent,
        color: content.palette.onAccent,
        fontFamily: `${HEADING_FONT}, "${HEADING_FONT} Ext", ${BODY_FONT}`,
        fontSize: written ? 280 : 420,
        lineHeight: 1,
      }}
    >
      {letter}
    </div>
  );
}

/**
 * A store's or a product's share card.
 *
 * @param props.content - What to say, and in which colours.
 * @param props.pictures - The loaded pictures.
 * @returns Markup for `next/og`.
 */
export function ShareCard({
  content,
  pictures,
}: {
  content: CardContent;
  pictures: CardPictures;
}): ReactElement {
  const { palette } = content;
  const layout = pictures.images.length > 0 ? content.layout : 'poster';
  const panel = PANEL_WIDTH[layout];
  const slots = pictureSlots(layout, pictures.images.length);

  const textWidth = WIDTH - panel - PAD - 44;
  const { category } = getFont(content.headingFont);
  // Bebas Neue has only capitals, and a mono's are no wider.
  const widens = category !== 'mono' && content.headingFont !== 'bebas-neue';
  const letter =
    (NARROW[content.headingFont] ?? LETTER[category]) *
    (content.headingCase === 'uppercase' && widens ? CAPITALS : 1);
  const headerHeight = pictures.logo || content.eyebrow ? LOGO_BOX.height + 24 : 0;
  const taglineHeight = content.tagline ? 34 * 1.35 * 3 + 24 : 0;
  const size = headlineSize(
    content.headline,
    textWidth,
    PANEL_HEIGHT - PAD * 1.7 - headerHeight - taglineHeight,
    letter + content.headingTracking,
  );

  return (
    <div
      style={{
        position: 'relative',
        display: 'flex',
        width: '100%',
        height: '100%',
        backgroundColor: palette.ground,
        color: palette.text,
        fontFamily: `${BODY_FONT}, "${BODY_FONT} Ext"`,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          position: 'absolute',
          display: 'flex',
          left: WIDTH - panel,
          top: 0,
          width: panel,
          height: PANEL_HEIGHT,
          overflow: 'hidden',
          // Two offset pictures leave two corners, which are the brand's. Otherwise only the gaps show.
          backgroundColor: slots.length === 2 ? palette.accent : palette.ground,
        }}
      >
        {layout === 'poster' ? <Initial content={content} /> : null}
        {slots.map((slot, index) => (
          <div
            key={index}
            style={{ position: 'absolute', display: 'flex', backgroundColor: palette.raised, ...slot }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- drawn, not a page */}
            <img
              src={pictures.images[index].src}
              width={slot.width}
              height={slot.height}
              style={{ objectFit: 'cover' }}
            />
          </div>
        ))}
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          width: PAD + textWidth,
          height: PANEL_HEIGHT,
          paddingLeft: PAD,
          paddingTop: PAD * 0.85,
          paddingBottom: PAD * 0.85,
        }}
      >
        {pictures.logo ? (
          <div
            style={{
              display: 'flex',
              alignSelf: 'flex-start',
              ...(content.logoOnPlate
                ? { padding: 16, backgroundColor: palette.raised, borderRadius: content.radius }
                : {}),
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- drawn, not a page */}
            <img src={pictures.logo.src} width={pictures.logo.width} height={pictures.logo.height} />
          </div>
        ) : content.eyebrow ? (
          <div style={{ display: 'block', fontSize: 34, lineHeight: 1.2, color: palette.muted, lineClamp: 1 }}>
            {content.eyebrow}
          </div>
        ) : null}

        <div style={{ display: 'flex', flexGrow: 1 }} />

        <div
          style={{
            display: 'block',
            fontFamily: `${HEADING_FONT}, "${HEADING_FONT} Ext", ${BODY_FONT}`,
            fontSize: size,
            lineHeight: 1.04,
            letterSpacing: size * content.headingTracking,
            textTransform: content.headingCase === 'uppercase' ? 'uppercase' : 'none',
          }}
        >
          {content.headline}
        </div>
        {content.tagline ? (
          <div
            style={{
              display: 'block',
              marginTop: 24,
              fontSize: 34,
              lineHeight: 1.35,
              color: palette.muted,
              lineClamp: 3,
            }}
          >
            {content.tagline}
          </div>
        ) : null}
      </div>

      <div
        style={{
          position: 'absolute',
          left: 0,
          bottom: 0,
          width: WIDTH,
          height: STRIP,
          backgroundColor: palette.accent,
        }}
      />
    </div>
  );
}
