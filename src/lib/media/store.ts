/**
 * Storing and reading product images.
 *
 * Every function here takes a store id and puts it in the `WHERE` clause. Media is the kind of
 * thing that feels like it does not need tenancy — it is "just a file" — which is exactly how an
 * enumerable id ends up serving one merchant's product photography to another's admin.
 *
 * Reads come in two shapes deliberately. `readMedia` fetches the bytes and is used by exactly one
 * route; everything else uses `listMedia`, which never selects the `bytes` column. Postgres keeps
 * a large value out of line, so a listing that does not name the column does not read it — but a
 * `SELECT *` would, and a library page pulling every image's bytes to render thumbnails is the
 * failure this separation exists to prevent.
 */

import { createHash } from 'crypto';
import type { PoolClient } from 'pg';
import { db } from '@/lib/database/connection';
import { AdminApiError } from '@/lib/api/AdminApiError';
import { probeImage, type ImageFormat } from './image';
import { MAX_LIBRARY_BYTES, PLATFORM_REQUEST_BYTES, formatSize } from './limits';
import { optimizeImage } from './optimize';

/**
 * The largest edge accepted, in pixels.
 *
 * A decompression bomb is a small file that claims enormous dimensions; nothing downstream here
 * decodes the image, but the storefront and the merchant's browser will.
 */
export const MAX_DIMENSION = 8000;

/** A stored image, without its bytes. */
export interface MediaRecord {
  /* The driver's row type is constrained to `Record<string, unknown>`. */
  [key: string]: unknown;
  id: string;
  url: string;
  content_type: ImageFormat;
  byte_size: number;
  width: number | null;
  height: number | null;
  filename: string | null;
  alt_text: string | null;
  created_at: string;
}

/** A stored image with its bytes, for serving. */
export interface MediaBytes {
  [key: string]: unknown;
  bytes: Buffer;
  content_type: ImageFormat;
  checksum: string;
}

/**
 * The public URL for a stored image.
 *
 * Content-addressed, so the URL for a given id never points at different bytes — which is what
 * makes the serving route's immutable cache header true rather than hopeful.
 *
 * @param id - The media row's id.
 * @returns A path the storefront and the admin can both render.
 */
export function mediaUrl(id: string): string {
  return `/api/media/${id}`;
}

/**
 * Store an uploaded image, or return the existing row when this store has uploaded it before.
 *
 * @param storeId - The owning store.
 * @param file - The uploaded file.
 * @param uploadedBy - The user id to attribute it to, when known.
 * @returns The stored image, and whether this call created it.
 * @throws {AdminApiError} When the file is too large, is not an image this platform accepts, or
 *   claims dimensions beyond {@link MAX_DIMENSION}, or the store's library is full.
 */
export async function storeMedia(
  storeId: string,
  file: File,
  uploadedBy?: string
): Promise<{ media: MediaRecord; created: boolean }> {
  const name = file.name || 'That file';
  /* No host this runs on delivers more; elsewhere this stops an unbounded read into memory. */
  if (file.size > PLATFORM_REQUEST_BYTES) {
    throw new AdminApiError(
      `${name} is ${formatSize(file.size)}. The limit is ${formatSize(PLATFORM_REQUEST_BYTES)}.`,
      413
    );
  }
  if (file.size === 0) {
    throw new AdminApiError(`${file.name || 'That file'} is empty.`, 400);
  }

  const received = Buffer.from(await file.arrayBuffer());

  const original = probeImage(received);
  if (!original) {
    throw new AdminApiError(
      `${name} is not a JPEG, PNG, GIF or WebP image. ` +
        'SVG files are not accepted because they can carry scripts.',
      415
    );
  }
  if (original.width > MAX_DIMENSION || original.height > MAX_DIMENSION) {
    throw new AdminApiError(
      `${file.name || 'That image'} is ${original.width}×${original.height}. ` +
        `The limit is ${MAX_DIMENSION} pixels on either edge.`,
      413
    );
  }

  /* Dimensions are checked first, so nothing is decoded that claims to be enormous. What is stored
   * is described from its own bytes, because compressing can change the format and the size. */
  const bytes = await optimizeImage(received, name);
  const probe = probeImage(bytes) ?? original;

  const checksum = createHash('sha256').update(bytes).digest('hex');

  /*
   * `DO UPDATE` on a no-op rather than `DO NOTHING`, so re-uploading a file the merchant already
   * has returns its row instead of an empty result the caller has to go and fetch. `xmax = 0` is
   * how Postgres tells us which branch ran: it is zero only for a row this statement inserted.
   *
   * Uploading an image again also restarts its grace period, or the sweep in `./cleanup` could
   * delete the row this just handed back before the merchant has saved it.
   */
  const result = await db.transaction(async (client) => {
    await refuseIfFull(client, storeId, checksum, bytes.length);
    return client.query<MediaRecord & { created: boolean }>(
    `INSERT INTO product_media
       (store_id, checksum, content_type, byte_size, width, height, filename, bytes, uploaded_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (store_id, checksum) DO UPDATE
       SET filename = COALESCE(product_media.filename, EXCLUDED.filename),
           unreferenced_since = NULL
     RETURNING id, content_type, byte_size, width, height, filename, alt_text, created_at,
               (xmax = 0) AS created`,
    [
      storeId,
      checksum,
      probe.format,
      bytes.length,
      probe.width,
      probe.height,
      (file.name || '').slice(0, 255) || null,
      bytes,
      uploadedBy ?? null
    ]
    );
  });

  const { created, ...row } = result.rows[0];
  return { media: { ...row, url: mediaUrl(row.id as string) }, created };
}

/**
 * Stop an upload that would take a store past {@link MAX_LIBRARY_BYTES}.
 *
 * One upload per store at a time from here to the commit, or a batch sent in parallel would each see
 * the same free space. An image the store already has takes none, so it is always let through.
 *
 * @param client - The transaction that will store it.
 * @param storeId - The owning store.
 * @param checksum - Of the bytes about to be stored.
 * @param size - Their length.
 * @throws {AdminApiError} 413 when there is no room.
 */
async function refuseIfFull(client: PoolClient, storeId: string, checksum: string, size: number): Promise<void> {
  await client.query('SELECT 1 FROM stores WHERE id = $1 FOR NO KEY UPDATE', [storeId]);
  const { rows } = await client.query<{ used: string; known: boolean }>(
    `SELECT COALESCE(SUM(byte_size), 0) AS used, COALESCE(bool_or(checksum = $2), false) AS known
       FROM product_media WHERE store_id = $1`,
    [storeId, checksum]
  );
  if (rows[0].known || Number(rows[0].used) + size <= MAX_LIBRARY_BYTES) return;
  throw new AdminApiError(
    `Your image library is full (${formatSize(MAX_LIBRARY_BYTES)}). ` +
      'Take images off your products and pages to make room; unused ones are deleted after a week.',
    413
  );
}

/**
 * Read one image's bytes for serving.
 *
 * Not store-scoped, and that is the one deliberate exception in this file: the URL is rendered on
 * a public storefront, where there is no session to scope by. The id is a version-4 UUID, so it is
 * unguessable, and the row carries nothing but the picture the merchant chose to publish.
 *
 * @param id - The media row's id.
 * @returns The bytes and their type, or null when there is no such row.
 */
export async function readMedia(id: string): Promise<MediaBytes | null> {
  const result = await db.query<MediaBytes>(
    'SELECT bytes, content_type, checksum FROM product_media WHERE id = $1',
    [id]
  );
  return result.rows[0] ?? null;
}

/**
 * The store's uploaded images, newest first. The id breaks ties: images uploaded together share a
 * timestamp, and without it one could appear on two pages and another on none.
 *
 * @param storeId - The owning store.
 * @param limit - How many to return.
 * @param offset - How many to skip.
 * @returns The images, without their bytes, and the total.
 */
export async function listMedia(
  storeId: string,
  limit = 50,
  offset = 0
): Promise<{ media: MediaRecord[]; total: number }> {
  const [rows, count] = await Promise.all([
    db.query<MediaRecord>(
      `SELECT id, content_type, byte_size, width, height, filename, alt_text, created_at
         FROM product_media
        WHERE store_id = $1
        ORDER BY created_at DESC, id
        LIMIT $2 OFFSET $3`,
      [storeId, limit, offset]
    ),
    db.query<{ total: string }>('SELECT COUNT(*) AS total FROM product_media WHERE store_id = $1', [
      storeId
    ])
  ]);

  return {
    media: rows.rows.map((row) => ({ ...row, url: mediaUrl(row.id) })),
    total: Number(count.rows[0]?.total ?? 0)
  };
}

/**
 * Delete one of the store's images, unless anything still uses it.
 *
 * "Uses" is the sweep's own test, `referenced_media_ids()` in migration 046, so a direct delete can
 * never remove what the sweep would keep. This used to detach the image from products and delete it
 * regardless, which broke blog posts, themes, pages and past orders showing the same row.
 *
 * Lock first, then look, for the reason given in `./cleanup`. Unlike the sweep this waits for a save
 * in progress, because somebody is waiting for the answer.
 *
 * @param storeId - The owning store.
 * @param id - The media row's id.
 * @returns False when there is no such image in this store.
 * @throws {AdminApiError} 409 when the image is still in use. Nothing is changed.
 */
export async function deleteMedia(storeId: string, id: string): Promise<boolean> {
  return db.transaction(async (client) => {
    const found = await client.query(
      'SELECT id FROM product_media WHERE id = $1 AND store_id = $2 FOR UPDATE',
      [id, storeId]
    );
    if (found.rows.length === 0) return false;

    const deleted = await client.query(
      `DELETE FROM product_media
        WHERE id = $1 AND store_id = $2
          AND id NOT IN (SELECT id FROM referenced_media_ids() AS id)`,
      [id, storeId]
    );
    if (deleted.rowCount === 0) {
      throw new AdminApiError(
        'This image is still in use by a product, blog post, page, theme or past order. ' +
          'Remove it there first.',
        409
      );
    }
    return true;
  });
}

/**
 * Set an image's alt text.
 *
 * @param storeId - The owning store.
 * @param id - The media row's id.
 * @param altText - The description, or null to clear it.
 * @returns The updated image, or null when there is no such image in this store.
 */
export async function setAltText(
  storeId: string,
  id: string,
  altText: string | null
): Promise<MediaRecord | null> {
  const result = await db.query<MediaRecord>(
    `UPDATE product_media SET alt_text = $3
      WHERE id = $1 AND store_id = $2
      RETURNING id, content_type, byte_size, width, height, filename, alt_text, created_at`,
    [id, storeId, altText?.slice(0, 500) || null]
  );
  const row = result.rows[0];
  return row ? { ...row, url: mediaUrl(row.id) } : null;
}
