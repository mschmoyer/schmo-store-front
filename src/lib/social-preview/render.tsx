import { ImageResponse } from 'next/og';
import sharp, { type Sharp } from 'sharp';

import { getStoreById } from '@/app/store/_lib/queries';
import { parseHex } from '@/lib/storefront-theme';

import { LOGO_BOX, pictureSlots, ShareCard } from './card';
import { storeCardContent, type CardContent } from './content';
import { cardFonts } from './fonts';
import { loadCardImage, type CardImage } from './images';
import { loadShareContext } from './load';
import { SOCIAL_CARD, type SocialPreviewSettings } from './settings';

/** WhatsApp ignores a picture much over this, and shows the link with none. */
const MAX_CARD_BYTES = 300_000;

/** A finished card. */
export interface RenderedCard {
  bytes: Buffer;
  contentType: 'image/jpeg';
  /** False when a picture could not be loaded, so the result should not be kept for long. */
  complete: boolean;
}

/**
 * Encode a card as the best JPEG that fits {@link MAX_CARD_BYTES}.
 *
 * @param image - The drawn card or the merchant's artwork.
 * @returns JPEG bytes.
 */
async function encode(image: Sharp): Promise<Buffer> {
  let bytes = Buffer.alloc(0);
  for (const quality of [88, 80, 70, 58]) {
    bytes = await image.clone().jpeg({ quality, mozjpeg: true, chromaSubsampling: '4:4:4' }).toBuffer();
    if (bytes.length <= MAX_CARD_BYTES) break;
  }
  return bytes;
}

/**
 * Turn a merchant's own artwork into a card.
 *
 * @param content - Names the artwork, its fit and its focus.
 * @returns The card, or null when the artwork cannot be read.
 */
async function renderArtwork(content: CardContent): Promise<Buffer | null> {
  if (!content.artwork) return null;
  const artwork = await loadCardImage(content.artwork, {
    ...SOCIAL_CARD,
    fit: content.artworkFit === 'contain' ? 'inside' : 'cover',
    focus: content.imageFocus,
  });
  if (!artwork) return null;

  const { r, g, b } = parseHex(content.palette.ground) ?? { r: 255, g: 255, b: 255 };
  const bytes = Buffer.from(artwork.src.slice(artwork.src.indexOf(',') + 1), 'base64');
  return encode(
    sharp(bytes)
      .resize({ ...SOCIAL_CARD, fit: 'contain', background: { r, g, b } })
      .flatten({ background: { r, g, b } }),
  );
}

/** @returns The text with its emoji taken out. */
const withoutEmoji = (text: string): string =>
  text.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u200d\ufe0f]/gu, '').trim();

/**
 * Draw a card.
 *
 * Always returns one. A picture that cannot be read is left out, and artwork that cannot be read is
 * replaced by the designed card, because a link with no picture at all is the thing to avoid.
 *
 * @param content - What to draw.
 * @returns The card.
 */
export async function renderCard(content: CardContent): Promise<RenderedCard> {
  const artwork = await renderArtwork(content);
  if (artwork) return { bytes: artwork, contentType: 'image/jpeg', complete: true };

  const slots = pictureSlots(content.layout, content.images.length);
  const [fonts, logo, ...loaded] = await Promise.all([
    cardFonts(content.headingFont),
    content.logo ? loadCardImage(content.logo, { ...LOGO_BOX, fit: 'inside', trim: true }) : null,
    ...slots.map((slot, index) =>
      loadCardImage(content.images[index], {
        width: Math.round(slot.width),
        height: Math.round(slot.height),
        fit: 'cover',
        focus: content.layout === 'photo' ? content.imageFocus : 'attention',
      }),
    ),
  ]);
  const images = loaded.filter((image): image is CardImage => image !== null);

  const draw = async (what: CardContent): Promise<Buffer> => {
    const card = <ShareCard content={what} pictures={{ logo, images }} />;
    return Buffer.from(await new ImageResponse(card, { ...SOCIAL_CARD, fonts }).arrayBuffer());
  };
  let complete =
    !content.artwork && images.length === slots.length && Boolean(logo) === Boolean(content.logo);
  let drawn: Buffer;
  try {
    drawn = await draw(content);
  } catch (error) {
    // The renderer downloads each emoji as it draws, and a failed download loses the whole card.
    console.warn('[social-preview] drawing again without emoji:', error);
    drawn = await draw({
      ...content,
      eyebrow: withoutEmoji(content.eyebrow),
      headline: withoutEmoji(content.headline),
      tagline: withoutEmoji(content.tagline),
    });
    complete = false;
  }

  return { bytes: await encode(sharp(drawn)), contentType: 'image/jpeg', complete };
}

/**
 * Draw a store's card, published or not. For the merchant's own preview.
 *
 * @param storeId - The store, from the session.
 * @param options.settings - Unsaved settings to draw with, in place of the saved ones.
 * @returns The card, or null when there is no such store.
 */
export async function renderStoreCard(
  storeId: string,
  options: { settings?: SocialPreviewSettings } = {},
): Promise<RenderedCard | null> {
  const store = await getStoreById(storeId);
  if (!store) return null;
  return renderCard(storeCardContent(await loadShareContext(store, options.settings)));
}
