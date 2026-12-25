/**
 * Checking link preview settings a merchant sent, before anything is saved or drawn.
 *
 * Reading is lenient (`parseSocialPreviewSettings`) and this is not: here somebody is waiting to be
 * told which field to fix.
 */

import type { z } from 'zod';

import { AdminApiError } from '@/lib/api/AdminApiError';
import type { assertNewMediaStored } from '@/lib/media/references';

import { SOCIAL_MAX_PRODUCTS, socialPreviewSchema, type SocialPreviewSettings } from './settings';

/** The pool, or a client inside a transaction. */
type Queryable = Parameters<typeof assertNewMediaStored>[0];

/** What is wrong, by setting name. */
export type SocialPreviewFieldErrors = Partial<Record<keyof SocialPreviewSettings, string>>;

/** One or more settings that cannot be accepted, each with a sentence for the merchant. */
export class SocialPreviewFieldError extends AdminApiError {
  readonly fields: SocialPreviewFieldErrors;

  /**
   * @param fields - The message for each bad setting. The first doubles as the overall message.
   */
  constructor(fields: SocialPreviewFieldErrors) {
    super(Object.values(fields)[0] ?? 'Check these settings and try again.', 422);
    this.name = 'SocialPreviewFieldError';
    this.fields = fields;
  }
}

/** What each setting is called in a message. */
const LABELS: Record<keyof SocialPreviewSettings, string> = {
  source: 'preview type',
  uploadedImage: 'artwork link',
  uploadedFit: 'artwork fit',
  layout: 'layout',
  ground: 'background color',
  headline: 'headline',
  tagline: 'tagline',
  image: 'image link',
  imageFocus: 'image focus',
  logo: 'logo link',
  productIds: 'product choice',
  shareTitle: 'share title',
  shareDescription: 'share description',
};

/**
 * Put a schema failure into words. Zod's own ("Too big: expected string to have <=60 characters") are
 * for developers.
 *
 * @param field - The setting it is about.
 * @param issue - What the schema objected to.
 * @returns A sentence that makes sense away from its field.
 */
function explain(field: keyof SocialPreviewSettings, issue: z.core.$ZodIssue): string {
  if (issue.code === 'custom') return issue.message;
  if (issue.code === 'too_big') {
    return field === 'productIds'
      ? `Choose up to ${SOCIAL_MAX_PRODUCTS} products.`
      : `Keep the ${LABELS[field]} to ${issue.maximum} characters or fewer.`;
  }
  return `The ${LABELS[field]} is missing or not one we recognize.`;
}

/**
 * Check a whole settings object from a request.
 *
 * @param body - The parsed request body. Untrusted.
 * @returns The settings, trimmed.
 * @throws {AdminApiError} 400 when it is not an object, 422 as {@link SocialPreviewFieldError} otherwise.
 */
export function validateSocialPreview(body: unknown): SocialPreviewSettings {
  const parsed = socialPreviewSchema.safeParse(body);
  if (!parsed.success) {
    const fields: SocialPreviewFieldErrors = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as keyof SocialPreviewSettings | undefined;
      if (!field) throw new AdminApiError('Send the link preview settings as a JSON object.', 400);
      fields[field] ??= explain(field, issue);
    }
    throw new SocialPreviewFieldError(fields);
  }
  if (parsed.data.source === 'uploaded' && !parsed.data.uploadedImage) {
    throw new SocialPreviewFieldError({
      uploadedImage: 'Upload your artwork first, or switch back to the card we make for you.',
    });
  }
  return parsed.data;
}

/**
 * Refuse products that this store does not sell, or that shoppers cannot see.
 *
 * Another store's product gets the same answer as one that never existed. Picks kept from a layout no longer
 * in use are let through: nothing draws them, and the form has no control to remove them with.
 *
 * @param on - The pool, or the transaction doing the write.
 * @param storeId - The tenant.
 * @param settings - What the merchant chose.
 * @throws {SocialPreviewFieldError} 422 naming `productIds`.
 */
export async function assertProductsPublished(
  on: Queryable,
  storeId: string,
  { source, layout, productIds }: SocialPreviewSettings
): Promise<void> {
  if (source !== 'generated' || layout !== 'products' || productIds.length === 0) return;
  const { rows } = await on.query<{ id: string; is_active: boolean | null }>(
    'SELECT id, is_active FROM products WHERE store_id = $1 AND id = ANY($2::uuid[])',
    [storeId, productIds]
  );
  if (rows.length < new Set(productIds.map((id) => id.toLowerCase())).size) {
    throw new SocialPreviewFieldError({
      productIds: 'A product you chose is no longer in your store. Remove it or choose another.',
    });
  }
  if (rows.some((row) => !row.is_active)) {
    throw new SocialPreviewFieldError({
      productIds: 'A product you chose is not published, so shoppers cannot see it. Publish it or choose another.',
    });
  }
}
