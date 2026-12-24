import sharp from 'sharp';

import { ownMediaIds } from '@/lib/media/references';
import { readMedia } from '@/lib/media/store';
import { fetchPublic } from '@/lib/net/public-fetch';
import { SITE_URL } from '@/lib/seo/siteUrl';

import type { SocialPreviewSettings } from './settings';

/**
 * Getting a merchant's pictures into a form the card renderer can draw.
 *
 * Everything goes through sharp first. The renderer reads neither WebP nor AVIF, and would embed a
 * 4000 px photograph whole.
 */

/** Crawlers give up on a slow image, so a slow picture host costs the picture and not the card. */
const FETCH_TIMEOUT_MS = 4_000;
const MAX_FETCH_BYTES = 12_000_000;
/** Refuses a small file that unpacks into an enormous one. */
const MAX_PIXELS = 50_000_000;

/** A picture ready to draw. */
export interface CardImage {
  /** A data URI. */
  src: string;
  width: number;
  height: number;
}

/** How a picture is fitted to its place on the card. */
export interface CardImageBox {
  width: number;
  height: number;
  /** `cover` fills and crops; `inside` keeps the whole picture. */
  fit: 'cover' | 'inside';
  /** Where to crop. `attention` finds the busiest part, for pictures nobody has positioned. */
  focus?: SocialPreviewSettings['imageFocus'] | 'attention';
  /** Remove an empty margin first, so that a logo lines up with the text below it. */
  trim?: boolean;
}

/**
 * Read an image a merchant referred to.
 *
 * Only static files are read from this site. A path may name any address here, including a share card,
 * and a card that used a card as its picture would never finish.
 *
 * @param ref - An uploaded image, a static path, or an https URL.
 * @returns The bytes.
 * @throws When it cannot be read.
 */
async function readImage(ref: string): Promise<Buffer> {
  const [mediaId] = ownMediaIds(ref);
  if (mediaId) {
    const media = await readMedia(mediaId);
    if (!media) throw new Error('That upload has been deleted.');
    return Buffer.from(media.bytes);
  }

  if (ref.startsWith('/')) {
    const url = new URL(ref, SITE_URL);
    const isStaticFile =
      url.origin === new URL(SITE_URL).origin &&
      /^\/(?!api\/|store\/|_next\/).+\.(png|jpe?g|webp|avif|gif|svg)$/i.test(url.pathname);
    if (!isStaticFile) throw new Error('Not a static image.');
    const response = await fetch(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Answered ${response.status}.`);
    return Buffer.from(await response.arrayBuffer());
  }

  const { body } = await fetchPublic(ref, {
    accept: 'image/*',
    acceptType: (type) => type.startsWith('image/'),
    maxBytes: MAX_FETCH_BYTES,
    timeoutMs: FETCH_TIMEOUT_MS,
  });
  return body;
}

/**
 * Load a picture and fit it to its place.
 *
 * @param ref - An uploaded image, a static path, or an https URL.
 * @param box - Where it goes.
 * @returns The picture, or null when it cannot be read. The card is drawn without it.
 */
export async function loadCardImage(ref: string, box: CardImageBox): Promise<CardImage | null> {
  try {
    const options = { limitInputPixels: MAX_PIXELS, density: 144 };
    const bytes = await readImage(ref);
    const source = sharp(box.trim ? await sharp(bytes, options).trim().toBuffer() : bytes, options).rotate();
    const { hasAlpha } = await source.metadata();
    const fitted = source.resize({
      width: box.width,
      height: box.height,
      fit: box.fit,
      position: box.focus === 'attention' ? sharp.strategy.attention : box.focus,
    });
    const { data, info } = await (hasAlpha ? fitted.png() : fitted.jpeg({ quality: 92 })).toBuffer({
      resolveWithObject: true,
    });
    return {
      src: `data:image/${info.format};base64,${data.toString('base64')}`,
      width: info.width,
      height: info.height,
    };
  } catch (error) {
    console.warn('[social-preview] picture left off a card:', error instanceof Error ? error.message : error);
    return null;
  }
}
