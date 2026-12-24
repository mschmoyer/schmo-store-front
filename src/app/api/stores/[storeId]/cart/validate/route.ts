import { NextRequest, NextResponse } from 'next/server';

import { getProductsForCart } from '@/app/store/_lib/queries';
import { repriceCart } from '@/lib/billing/cart';
import { isHoldId } from '@/lib/billing/reservations';
import type { ClientCartItem } from '@/lib/billing/types';
import { isPublicStore } from '@/lib/database/public-store';

const UUID = /^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/;

/**
 * `POST /api/stores/[storeId]/cart/validate`
 *
 * Re-price a cart from the database.
 *
 * The storefront cart lives in `localStorage`, which means every number in it is attacker-controlled:
 * a shopper can open devtools and set `price` to `0.01` before checking out. The client sends only
 * which variant and how many, and gets back the authoritative name, price, image and stock.
 *
 * It prices through `repriceCart`, the function checkout charges from, so the cart cannot show a
 * price or accept a combination that checkout would then refuse. A line for more than there is comes
 * back reduced to what is left. A line for a product that has since gained options comes back removed,
 * with a message asking the shopper to choose, because picking a size for them would be a guess.
 *
 * It is deliberately unauthenticated and read-only: it exposes nothing a shopper cannot already see
 * on the product page.
 *
 * @param request - `{ items: [{ product_id, variant_id, quantity }], previousHoldId }`
 * @param context - Route params holding the store id
 * @returns Live line data, plus the lines that cannot be bought and why
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ storeId: string }> },
) {
  try {
    const { storeId } = await context.params;
    if (!UUID.test(storeId)) {
      return NextResponse.json({ success: false, error: 'Invalid store' }, { status: 400 });
    }
    if (!(await isPublicStore(storeId))) {
      return NextResponse.json({ success: false, error: 'Store not found' }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as {
      items?: unknown;
      previousHoldId?: unknown;
    } | null;
    const wanted = (Array.isArray(body?.items) ? body.items : [])
      .slice(0, 100)
      .flatMap((entry: unknown): ClientCartItem[] => {
        const item = (entry ?? {}) as Partial<Record<keyof ClientCartItem, unknown>>;
        if (typeof item.product_id !== 'string' || !UUID.test(item.product_id)) return [];
        return [
          {
            product_id: item.product_id,
            variant_id: typeof item.variant_id === 'string' ? item.variant_id : null,
            quantity: Math.min(Math.max(Math.floor(Number(item.quantity) || 1), 1), 99),
          },
        ];
      });

    if (wanted.length === 0) {
      return NextResponse.json({ success: true, data: { items: [], removed: [] } });
    }

    const ownHoldId = isHoldId(body?.previousHoldId) ? body.previousHoldId : null;
    let priced = await repriceCart({ storeId, items: wanted, ownHoldId });

    // Reduce a line to what is left rather than dropping it.
    const short = priced.rejected.filter(
      (line) => line.reason === 'insufficient_stock' && (line.available ?? 0) > 0,
    );
    if (short.length > 0) {
      const rest = priced.rejected.filter((line) => !short.includes(line));
      priced = await repriceCart({
        storeId,
        ownHoldId,
        items: [
          ...priced.items.map((item) => ({
            product_id: item.productId,
            variant_id: item.variantId,
            quantity: item.quantity,
          })),
          ...short.map((line) => ({
            product_id: line.requestedId,
            variant_id: line.variantId,
            quantity: line.available ?? 1,
          })),
        ],
      });
      priced.rejected.push(...rest);
    }

    /**
     * The key the browser stored a line under. A product without options is stored without a variant,
     * and has to be answered the same way or the browser would not recognise its own line.
     */
    const storedVariant = (productId: string, variantId: string | null | undefined) =>
      wanted.some((line) => line.product_id === productId && line.variant_id === variantId)
        ? (variantId ?? null)
        : null;

    const slugs = new Map(
      (await getProductsForCart(storeId, priced.items.map((item) => item.productId))).map(
        (product) => [product.id, product.slug],
      ),
    );

    return NextResponse.json({
      success: true,
      data: {
        items: priced.items.map((item) => ({
          product_id: item.productId,
          variant_id: storedVariant(item.productId, item.variantId),
          variant_title: item.variantTitle ?? null,
          sku: item.sku,
          name: item.name,
          slug: slugs.get(item.productId) ?? '',
          price: item.unitPriceCents / 100,
          quantity: item.quantity,
          thumbnail_url: item.imageUrl ?? '',
          max_quantity: Math.min(priced.stock[item.variantId ?? ''] ?? 99, 99),
        })),
        removed: priced.rejected.map((line) => ({
          product_id: line.requestedId,
          variant_id: storedVariant(line.requestedId, line.variantId),
          message: line.message,
        })),
      },
    });
  } catch (error) {
    console.error('[storefront] cart validation failed', error);
    return NextResponse.json(
      { success: false, error: 'Could not validate cart' },
      { status: 500 },
    );
  }
}
