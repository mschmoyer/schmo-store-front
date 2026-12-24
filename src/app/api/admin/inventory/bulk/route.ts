/**
 * Settings for many variants at once, from the stock grid's selection.
 *
 * The catalogue's bulk endpoint works on products, so from a grid of variants it would change sizes
 * the merchant never selected.
 */

import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import { requireAuth } from '@/lib/auth/session';
import { adminErrorResponse, AdminApiError } from '@/lib/api/adminError';
import { findStockVariant } from '@/lib/inventory/variantRows';
import { applySettings, parseSettings, VARIANT_SETTINGS } from '../_lib/settings';

/** The grid's largest page. */
const MAX_ITEMS = 250;

/**
 * POST /api/admin/inventory/bulk
 *
 * Body: `{ items: [{ product_id, variant_id }], reorder_point? | low_stock_threshold? |
 * track_inventory? }`. All of it is applied or none.
 *
 * @param request - The incoming request.
 * @returns How many variants were updated.
 */
export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    if (!user.storeId) throw new AdminApiError('Store not found', 404);
    const storeId = user.storeId;

    const body = await request.json().catch(() => ({}));
    const items: Array<{ product_id?: unknown; variant_id?: unknown }> = Array.isArray(body.items)
      ? body.items
      : [];
    if (items.length === 0) throw new AdminApiError('Select at least one row', 400);
    if (items.length > MAX_ITEMS) {
      throw new AdminApiError(`Change at most ${MAX_ITEMS} rows at a time`, 413);
    }

    const settings = parseSettings(body);
    if (Object.keys(settings).some((column) => !VARIANT_SETTINGS.includes(column))) {
      throw new AdminApiError('Only per-variant settings can be changed in bulk', 400);
    }

    await db.transaction(async (tx) => {
      /* Sorted so two overlapping bulk edits lock products in the same order. */
      const ordered = [...items].sort((a, b) =>
        String(a.product_id).localeCompare(String(b.product_id))
      );
      for (const item of ordered) {
        const variant = await findStockVariant(
          storeId,
          String(item.product_id ?? ''),
          item.variant_id,
          tx
        );
        await applySettings(tx, storeId, variant, settings);
      }
    });

    return NextResponse.json({ success: true, data: { updated: items.length } });
  } catch (error) {
    return adminErrorResponse(error, 'inventory.bulk');
  }
}
