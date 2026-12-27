import { NextRequest, NextResponse } from 'next/server';

import { findSellableItems } from '@/lib/billing/manual-orders';

import { manualOrderAuthor, manualOrderFailure } from '../_shared';

/**
 * GET /api/admin/orders/manual/products?q=
 *
 * What the store has for sale, one result per option, for the Add order screen.
 *
 * @param request - Requires an authenticated admin session.
 * @returns `{ success, data: { items } }`.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const { storeId } = await manualOrderAuthor(request);
    const query = (request.nextUrl.searchParams.get('q') ?? '').slice(0, 200);
    return NextResponse.json({ success: true, data: { items: await findSellableItems(storeId, query) } });
  } catch (error) {
    return manualOrderFailure(error, 'orders.manual.products');
  }
}
