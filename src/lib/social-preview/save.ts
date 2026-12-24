/** Storing a merchant's link preview settings, and checking them against what the store holds. */

import { db } from '@/lib/database/connection';
import { assertNewMediaStored, saveWithMedia } from '@/lib/media/references';

import { SOCIAL_PREVIEW_KEY, parseSocialPreviewSettings, type SocialPreviewSettings } from './settings';
import { assertProductsPublished } from './validate';

const STORED = 'SELECT config_value FROM store_config WHERE store_id = $1 AND config_key = $2';

/**
 * Save a store's link preview settings, replacing what was there.
 *
 * @param storeId - The tenant.
 * @param settings - Settings that have been through `validateSocialPreview`.
 * @returns What is now stored.
 * @throws {AdminApiError} 422 when a product is not this store's or not published, or when a newly
 *   attached upload has been deleted. Nothing is saved.
 */
export async function saveSocialPreviewSettings(
  storeId: string,
  settings: SocialPreviewSettings
): Promise<SocialPreviewSettings> {
  const saved = await saveWithMedia(
    db,
    settings,
    (tx) => tx.query(`${STORED} FOR UPDATE`, [storeId, SOCIAL_PREVIEW_KEY]),
    async (on) => {
      await assertProductsPublished(on, storeId, settings.productIds);
      return on.query<{ config_value: string }>(
        `INSERT INTO store_config (store_id, config_key, config_value, config_type, is_public)
         VALUES ($1, $2, $3, 'json', FALSE)
         ON CONFLICT (store_id, config_key) DO UPDATE
            SET config_value = EXCLUDED.config_value, config_type = 'json', is_public = FALSE,
                updated_at = CURRENT_TIMESTAMP
         RETURNING config_value`,
        [storeId, SOCIAL_PREVIEW_KEY, JSON.stringify(settings)]
      );
    }
  );
  return parseSocialPreviewSettings(saved.rows[0].config_value);
}

/**
 * Refuse settings that {@link saveSocialPreviewSettings} would refuse, without saving them.
 *
 * So that a preview never shows a card the merchant then cannot keep.
 *
 * @param storeId - The tenant.
 * @param settings - Settings that have been through `validateSocialPreview`.
 * @throws {AdminApiError} 422, as a save would.
 */
export async function assertSocialPreviewSavable(
  storeId: string,
  settings: SocialPreviewSettings
): Promise<void> {
  await assertProductsPublished(db, storeId, settings.productIds);
  const stored = await db.query(STORED, [storeId, SOCIAL_PREVIEW_KEY]);
  await assertNewMediaStored(db, stored.rows, settings);
}
