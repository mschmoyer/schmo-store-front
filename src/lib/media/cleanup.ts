/**
 * Deleting uploaded images that nothing uses any more.
 *
 * Nothing here runs when a merchant removes an image. Removing only unlinks, because the same row
 * can be on another product, in a blog post, in a theme or on a past order, and because an open
 * form elsewhere may be about to save it. A daily sweep decides instead, which also covers what no
 * save would ever report: cancelled forms, failed saves and closed tabs.
 *
 * An image goes only after two separate findings: a sweep saw it unused and stamped
 * `unreferenced_since`, and at least {@link MEDIA_GRACE_DAYS} later another sweep still did. Being
 * used again, or uploaded again, clears the stamp.
 *
 * What counts as "used" is `referenced_media_ids()` in migration 046. Unlike the rest of this
 * library it is deliberately not scoped to a store: an image URL is public, so another store may
 * have pasted it, and a sweep that looked at one store would break that page.
 */

import { db } from '@/lib/database/connection';

/** Days an image must stay unused before it is deleted. */
export const MEDIA_GRACE_DAYS = 7;

/** Most images deleted in one transaction, so locks are held briefly. */
const DELETE_BATCH = 100;

/** Most batches in one run. Anything left is picked up the next day. */
const MAX_BATCHES = 10;

/** What one sweep did. */
export interface MediaSweepResult {
  graceDays: number;
  /** Images newly found unused; their grace period starts now. */
  marked: number;
  /** Images that had been marked and are in use again. */
  restored: number;
  deleted: number;
  freedBytes: number;
  timestamp: string;
}

/**
 * Mark unused images, then delete the ones that have stayed unused through the grace period.
 *
 * @param graceDays - Days of disuse required. Defaults to {@link MEDIA_GRACE_DAYS}.
 * @returns The real counts, including zeros.
 */
export async function sweepUnusedMedia(graceDays = MEDIA_GRACE_DAYS): Promise<MediaSweepResult> {
  const changed = await db.query<{ unused: boolean }>(
    `WITH used AS MATERIALIZED (SELECT id FROM referenced_media_ids() AS id)
     UPDATE product_media m
        SET unreferenced_since = CASE WHEN m.unreferenced_since IS NULL THEN NOW() END
      WHERE (m.unreferenced_since IS NULL) = (m.id NOT IN (SELECT id FROM used))
      RETURNING m.unreferenced_since IS NOT NULL AS unused`
  );
  const marked = changed.rows.filter((row) => row.unused).length;

  let deleted = 0;
  let freedBytes = 0;
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    const removed = await deleteExpiredBatch(graceDays);
    deleted += removed.length;
    freedBytes += removed.reduce((sum, bytes) => sum + bytes, 0);
    if (removed.length < DELETE_BATCH) break;
  }

  return {
    graceDays,
    marked,
    restored: changed.rows.length - marked,
    deleted,
    freedBytes,
    timestamp: new Date().toISOString()
  };
}

/**
 * Delete one batch of images whose grace period is over.
 *
 * Lock first, then look, as two statements. Each statement sees what was committed when it began,
 * so the second one sees any save that finished before the lock was taken; a save still in progress
 * already holds the row through migration 046's trigger, and `SKIP LOCKED` passes over it.
 *
 * @param graceDays - Days of disuse required.
 * @returns The size in bytes of each image deleted.
 */
async function deleteExpiredBatch(graceDays: number): Promise<number[]> {
  return db.transaction(async (tx) => {
    const locked = await tx.query<{ id: string }>(
      `SELECT id FROM product_media
        WHERE unreferenced_since <= NOW() - make_interval(days => $1::int)
        ORDER BY unreferenced_since
        LIMIT $2
        FOR UPDATE SKIP LOCKED`,
      [graceDays, DELETE_BATCH]
    );
    if (locked.rows.length === 0) return [];

    const removed = await tx.query<{ byte_size: number }>(
      `DELETE FROM product_media
        WHERE id = ANY($1::uuid[])
          AND id NOT IN (SELECT id FROM referenced_media_ids() AS id)
        RETURNING byte_size`,
      [locked.rows.map((row) => row.id)]
    );
    return removed.rows.map((row) => row.byte_size);
  });
}
