/** `GET /api/mobile/products?stock=all|low|out&search=&page=` — stock at a glance, most urgent first. */

import { NextResponse } from 'next/server';
import type { StockStatus } from '@/app/api/admin/products/_lib/query';
import { withSession } from '@/lib/auth/route';
import { countMobileStock, listMobileProducts } from '@/lib/mobile/overview';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 40;

const STOCK_FILTERS: Record<string, StockStatus | undefined> = { low: 'low_stock', out: 'out_of_stock' };

/** One page of products on sale, with the counts for the filters. */
export const GET = withSession(async (request, session) => {
  if (!session.storeId) {
    return NextResponse.json({ success: false, error: 'Store not found' }, { status: 404 });
  }
  const query = request.nextUrl.searchParams;
  const page = Math.max(1, Number.parseInt(query.get('page') ?? '1', 10) || 1);
  const [rows, counts] = await Promise.all([
    // One extra row says whether there is another page.
    listMobileProducts(
      session.storeId,
      { search: query.get('search')?.trim() || undefined, stockStatus: STOCK_FILTERS[query.get('stock') ?? ''] },
      PAGE_SIZE + 1,
      (page - 1) * PAGE_SIZE
    ),
    countMobileStock(session.storeId),
  ]);
  return NextResponse.json({
    success: true,
    data: { products: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE, counts },
  });
});
