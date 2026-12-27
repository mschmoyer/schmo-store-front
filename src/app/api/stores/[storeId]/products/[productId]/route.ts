import { NextRequest, NextResponse } from 'next/server';
import { limitByIp } from '@/lib/auth/public-limit';
import { db } from '@/lib/database/connection';
import { isPublicStore } from '@/lib/database/public-store';
import { readStorefrontVariants } from '@/lib/catalog/variants.db';

/**
 * GET /api/stores/[storeId]/products/[productId]
 *
 * One product as the public sees it, with its options and variants when it has any.
 *
 * @param request - The incoming request.
 * @param context - Route params: the store and a product id, SKU or ShipStation id.
 * @returns The product, its stock across variants and a reviews summary.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ storeId: string; productId: string }> }
) {
  try {
    const { storeId, productId } = await params;
    if (!(await isPublicStore(storeId))) {
      return NextResponse.json(
        { success: false, error: 'Product not found', code: 'PRODUCT_NOT_FOUND' },
        { status: 404 }
      );
    }
    
    // Get the product by ID or SKU
    let productQuery = '';
    let queryParams = [];
    
    // Check if productId is a UUID or SKU/shipstation_product_id
    if (productId.includes('-') && productId.length === 36) {
      // Looks like a UUID
      productQuery = `
        SELECT 
          p.*,
          c.name as category_name
        FROM products p
        LEFT JOIN categories c ON p.category_id = c.id
        WHERE p.id = $1 AND p.store_id = $2 AND p.is_active = true
      `;
      queryParams = [productId, storeId];
    } else {
      // Treat as SKU or shipstation_product_id
      productQuery = `
        SELECT 
          p.*,
          c.name as category_name
        FROM products p
        LEFT JOIN categories c ON p.category_id = c.id
        WHERE (lower(p.sku) = lower($1) OR p.shipstation_product_id = $1) 
        AND p.store_id = $2 AND p.is_active = true
      `;
      queryParams = [productId, storeId];
    }
    
    const productResult = await db.query(productQuery, queryParams);
    
    if (productResult.rows.length === 0) {
      return NextResponse.json({
        success: false,
        error: 'Product not found',
        code: 'PRODUCT_NOT_FOUND'
      }, { status: 404 });
    }
    
    const product = productResult.rows[0];
    
    /* Units across the variants on sale. An oversold one counts as none rather than cancelling
     * out stock of another. */
    const stock = await db.query<{ total: number }>(
      `SELECT COALESCE(SUM(GREATEST(available, 0)), 0)::int AS total
         FROM variant_stock
        WHERE product_id = $1 AND store_id = $2 AND is_active`,
      [product.id, storeId]
    );
    const inventoryLevel = stock.rows[0]?.total ?? 0;

    /* Null for a product without options, which then has nothing to add. */
    const choices = await readStorefrontVariants(storeId, String(product.id));
    
    // Transform product to match expected format
    const enhancedProduct = {
      product_id: product.shipstation_product_id || product.id,
      sku: product.sku,
      name: product.name,
      description: product.short_description || product.long_description,
      customs_description: product.long_description,
      customs_value: {
        amount: parseFloat(String(product.override_price || product.sale_price || product.base_price || '0')),
        currency: 'USD'
      },
      weight: product.weight ? {
        value: parseFloat(String(product.weight)),
        unit: product.weight_unit || 'lb'
      } : null,
      dimensions: (product.length && product.width && product.height) ? {
        length: parseFloat(String(product.length)),
        width: parseFloat(String(product.width)),
        height: parseFloat(String(product.height)),
        unit: product.dimension_unit || 'in'
      } : null,
      thumbnail_url: product.featured_image_url,
      active: product.is_active,
      product_category: product.category_name ? {
        name: product.category_name
      } : null,
      // Additional fields for better UX
      slug: product.slug,
      price: parseFloat(String(product.override_price || product.sale_price || product.base_price || '0')),
      display_price: parseFloat(String(product.override_price || product.sale_price || product.base_price || '0')),
      base_price: parseFloat(String(product.base_price || '0')),
      sale_price: product.sale_price ? parseFloat(String(product.sale_price)) : null,
      override_price: product.override_price ? parseFloat(String(product.override_price)) : null,
      inventory_level: inventoryLevel,
      has_options: choices !== null,
      ...(choices ? { options: choices.options, variants: choices.variants } : {}),
      is_featured: product.is_featured,
      gallery_images: product.gallery_images || [],
      meta_title: product.meta_title,
      meta_description: product.meta_description
    };
    
    // Mock reviews summary for now
    const reviewsSummary = {
      product_id: product.shipstation_product_id || product.id,
      total_reviews: 0,
      average_rating: 0,
      rating_distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      verified_purchase_count: 0,
      recent_reviews: [],
      featured_reviews: [],
      last_updated: new Date().toISOString()
    };
    
    // Track product view analytics
    try {
      // Past the limit the page still loads; only the count stops, so a script cannot invent popularity.
      const counted = (await limitByIp(request, 'product-view', 300)) === null;
      if (counted) await db.query(`
        INSERT INTO page_analytics (
          id, store_id, page_path, page_title, event_type, product_id, created_at
        ) VALUES (
          gen_random_uuid(), $1, $2, $3, 'product_view', $4, NOW()
        )
      `, [
        storeId, 
        `/store/${storeId}/product/${productId}`,
        product.name,
        product.id
      ]);
    } catch (analyticsError) {
      console.warn('Failed to track product view:', analyticsError);
      // Continue without analytics
    }
    
    return NextResponse.json({
      success: true,
      data: {
        product: enhancedProduct,
        reviews: reviewsSummary,
        inventory: {
          available: inventoryLevel,
          last_updated: new Date().toISOString()
        }
      }
    });
    
  } catch (error) {
    console.error('Error fetching product:', error);
    return NextResponse.json({
      success: false,
      error: 'Failed to fetch product',
      code: 'FETCH_ERROR'
    }, { status: 500 });
  }
}