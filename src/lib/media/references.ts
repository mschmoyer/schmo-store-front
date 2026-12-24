/**
 * Refusing to save a link to an uploaded image that has since been deleted.
 *
 * Reachable by leaving a form open past the grace period in `./cleanup`, or by pasting an old link.
 * Only this platform's own images are checked. An image hosted anywhere else is not ours to vouch
 * for, even when its path happens to look like ours.
 */

import type { QueryResult } from 'pg';
import { AdminApiError } from '@/lib/api/AdminApiError';

/** Something that runs a statement: the pool, or a client inside a transaction. */
interface Queryable {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params?: unknown[]
  ): Promise<QueryResult<T>>;
}

/** The pool, which can also open a transaction. */
interface Database extends Queryable {
  transaction<T>(callback: (tx: Queryable) => Promise<T>): Promise<T>;
}

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const OWN_HOST = (process.env.NEXT_PUBLIC_CANONICAL_HOST || 'rebelshops.com').replace(/\./g, '\\.');

/**
 * A link to one of our images inside any text: a bare value, HTML or Markdown. A relative path only
 * counts where a link can begin, so `https://cdn.example.com/api/media/<id>` is left alone.
 */
const OWN_IMAGE = new RegExp(
  `(?:^|["'(<\\s])(?:https?://(?:www\\.)?${OWN_HOST})?/api/media/(${UUID})`,
  'gi'
);

/**
 * The ids of our own uploaded images linked from a value.
 *
 * @param value - Text, or any nesting of arrays and objects holding it.
 * @returns Distinct lower-case ids.
 */
export function ownMediaIds(value: unknown): string[] {
  const ids = new Set<string>();
  const visit = (node: unknown): void => {
    if (typeof node === 'string') {
      for (const match of node.matchAll(OWN_IMAGE)) ids.add(match[1].toLowerCase());
    } else if (node && typeof node === 'object') {
      Object.values(node).forEach(visit);
    }
  };
  visit(value);
  return [...ids];
}

/**
 * Refuse a save that attaches an uploaded image which no longer exists.
 *
 * Call it after the write and inside its transaction: by then migration 046's trigger has settled any
 * race with a delete, so the answer is final. Images the record already had are not checked, or one
 * old broken link would block every later edit.
 *
 * @param tx - The transaction doing the write.
 * @param before - What the record held before.
 * @param after - What it holds now.
 * @throws {AdminApiError} 422 when a newly attached image is gone.
 */
export async function assertNewMediaStored(
  tx: Queryable,
  before: unknown,
  after: unknown
): Promise<void> {
  const held = new Set(ownMediaIds(before));
  const added = ownMediaIds(after).filter((id) => !held.has(id));
  if (added.length === 0) return;

  const found = await tx.query('SELECT id FROM product_media WHERE id = ANY($1::uuid[])', [added]);
  if (found.rows.length < added.length) {
    throw new AdminApiError(
      'An image you added is no longer stored. Uploaded images that are never saved are deleted ' +
        'after a while. Remove it, upload it again, and save.',
      422
    );
  }
}

/**
 * Run a write that may attach uploaded images, undoing it if one of them is gone.
 *
 * A write that links to none of our images runs on its own, without the transaction.
 *
 * @param db - The pool.
 * @param after - The content being saved.
 * @param readBefore - Reads what the record holds now, or null for a new record. It must lock the row:
 *   otherwise an image could be removed and deleted between this read and the write, and still pass
 *   as one the record already had.
 * @param write - Performs the write on the connection it is given.
 * @returns Whatever `write` returned.
 * @throws {AdminApiError} 422 when a newly attached image is gone. Nothing is saved.
 */
export async function saveWithMedia<T>(
  db: Database,
  after: unknown,
  readBefore: (tx: Queryable) => Promise<{ rows: unknown[] } | null>,
  write: (on: Queryable) => Promise<T>
): Promise<T> {
  if (ownMediaIds(after).length === 0) return write(db);
  return db.transaction(async (tx) => {
    const before = await readBefore(tx);
    const result = await write(tx);
    await assertNewMediaStored(tx, before?.rows, after);
    return result;
  });
}

/**
 * Whether a link points at one of our own images that has been deleted.
 *
 * For writes with nobody there to correct them, such as a ShipStation sync, where refusing would hold
 * up the rest of the catalogue. An image that does exist stays locked until the transaction ends, so
 * it cannot be deleted before the write that follows.
 *
 * @param tx - The transaction doing the write.
 * @param url - The image link received.
 * @returns True only for our own image, and only when it is gone. External links are never dead.
 */
export async function isDeadImage(tx: Queryable, url: unknown): Promise<boolean> {
  const ids = ownMediaIds(url);
  if (ids.length === 0) return false;
  const found = await tx.query(
    'SELECT id FROM product_media WHERE id = ANY($1::uuid[]) FOR KEY SHARE',
    [ids]
  );
  return found.rows.length < ids.length;
}

/**
 * Leave out the thumbnails that can no longer be shown, and lock the rest so they stay.
 *
 * For checkout. An order must never be refused, held up or lost over a picture, so unlike the saves
 * above this does not throw. A delete in progress is waited for briefly (`hold_media()` in migration
 * 046), and if the check itself fails, our own thumbnails are left out and the order goes ahead.
 *
 * @param tx - The transaction about to record these items.
 * @param items - What was bought.
 * @returns The same items, with `imageUrl` null where our own image is gone. External links are kept.
 */
export async function withLiveThumbnails<T extends { readonly imageUrl: string | null }>(
  tx: Queryable,
  items: readonly T[]
): Promise<T[]> {
  const ids = ownMediaIds(items.map((item) => item.imageUrl));
  if (ids.length === 0) return [...items];

  let held = new Set<string>();
  /* A failed statement would otherwise abort the whole transaction, and the order with it. */
  await tx.query('SAVEPOINT thumbnails');
  try {
    const { rows } = await tx.query<{ ids: string[] }>('SELECT hold_media($1::uuid[]) AS ids', [ids]);
    held = new Set(rows[0].ids);
    await tx.query('RELEASE SAVEPOINT thumbnails');
  } catch (error) {
    held.clear();
    await tx.query('ROLLBACK TO SAVEPOINT thumbnails');
    console.error('Order thumbnails left out:', error instanceof Error ? error.message : error);
  }
  return items.map((item) =>
    ownMediaIds(item.imageUrl).every((id) => held.has(id)) ? item : { ...item, imageUrl: null }
  );
}
