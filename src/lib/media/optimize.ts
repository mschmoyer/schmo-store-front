/**
 * Bringing an uploaded image down to a sensible size before it is stored.
 *
 * The browser normally does this first, because a large file cannot reach the server at all (see
 * `./limits`). This is the pass that decides. It catches what a browser could not finish - Safari
 * cannot write WebP, so a transparent PNG arrives still large - and anything posted directly.
 */

import sharp from 'sharp';
import { AdminApiError } from '@/lib/api/AdminApiError';
import { isAnimated } from './image';
import { withoutMetadata } from './metadata';
import { COMPRESSION_STEPS, MAX_STORED_BYTES, formatSize } from './limits';

/**
 * Make an image fit within {@link MAX_STORED_BYTES}, or refuse it.
 *
 * Re-encoded images become WebP, which keeps transparency at photographic sizes. They are turned
 * upright first, since the camera's rotation tag goes with the rest of the metadata, GPS position
 * included. Aspect ratio is kept and nothing is enlarged. A file already small enough loses only its
 * metadata: the picture itself is not re-encoded.
 *
 * Animations are left alone: re-encoding one risks its timing, so it either fits or is refused.
 *
 * @param original - An image `probeImage` has already accepted.
 * @param name - What to call the file in an error.
 * @returns The bytes to store, never with where or when a photograph was taken.
 * @throws {AdminApiError} 413 when it cannot be made small enough, 415 when it cannot be decoded.
 */
export async function optimizeImage(original: Buffer, name: string): Promise<Buffer> {
  const clean = withoutMetadata(original);
  if (clean && clean.length <= MAX_STORED_BYTES) return clean;
  const bytes = clean ?? original;

  if (isAnimated(bytes)) {
    if (!clean) throw new AdminApiError(`${name} could not be read. It may be damaged; try exporting it again.`, 415);
    throw new AdminApiError(
      `${name} is ${formatSize(bytes.length)}. Animated images are not compressed, so they must be ` +
        `${formatSize(MAX_STORED_BYTES)} or smaller.`,
      413
    );
  }

  try {
    for (const { edge, quality } of COMPRESSION_STEPS) {
      const candidate = await sharp(bytes)
        .rotate()
        .resize({ width: edge, height: edge, fit: 'inside', withoutEnlargement: true })
        .webp({ quality })
        .toBuffer();
      if (candidate.length <= MAX_STORED_BYTES) return candidate;
    }
  } catch (error) {
    console.error('Image could not be optimized:', error instanceof Error ? error.message : error);
    throw new AdminApiError(`${name} could not be read. It may be damaged; try exporting it again.`, 415);
  }

  throw new AdminApiError(
    `${name} could not be brought down to ${formatSize(MAX_STORED_BYTES)} without visibly spoiling it. ` +
      'Try a smaller or simpler version.',
    413
  );
}

/**
 * Draw an uploaded image as a square icon.
 *
 * The whole image is kept, with room around it when it is not square, since cropping a logo loses
 * part of a word.
 *
 * @param bytes - A stored image.
 * @param size - Width and height in pixels.
 * @param on - A six-digit hex colour to lay it on. Without one, see-through pixels stay that way.
 * @returns PNG bytes.
 */
export async function iconPng(bytes: Buffer, size: number, on: string | null): Promise<Buffer> {
  // Sharp flattens before it pads, in whichever order they are written, so the room needs the colour too.
  const background = on ? `#${on}` : { r: 0, g: 0, b: 0, alpha: 0 };
  const image = sharp(bytes).rotate().resize({ width: size, height: size, fit: 'contain', background });
  return (on ? image.flatten({ background }) : image).png().toBuffer();
}
