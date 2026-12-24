import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/session';
import { shipStationFetch } from '@/lib/shipstation/client';
import { getIntegration } from '@/lib/shipstation/credentials';

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const { searchParams } = new URL(request.url);
    
    const integration = user.storeId ? await getIntegration(user.storeId, { activeOnly: true }) : null;
    if (!integration?.credential) {
      return NextResponse.json({
        error: 'ShipStation is not connected',
        message: 'Connect ShipStation under Integrations first.',
        code: 'MISSING_INTEGRATION'
      }, { status: 400 });
    }
    
    // Forward query parameters to ShipStation API
    const query = new URLSearchParams();
    
    const skuParam = searchParams.get('sku');
    if (skuParam) {
      query.set('sku', skuParam);
    }
    
    if (searchParams.get('inventory_warehouse_id')) {
      query.set('inventory_warehouse_id', searchParams.get('inventory_warehouse_id')!);
    }
    
    if (searchParams.get('inventory_location_id')) {
      query.set('inventory_location_id', searchParams.get('inventory_location_id')!);
    }
    
    query.set('group_by', searchParams.get('group_by') || 'warehouse');
    
    if (searchParams.get('limit')) {
      query.set('limit', searchParams.get('limit')!);
    }
    
    const queryString = query.toString();
    const response = await shipStationFetch(`/v2/inventory?${queryString}`, {
      credential: integration.credential,
      operation: 'read inventory',
      maxAttempts: 2
    });

    if (!response.ok) {
      console.error(`ShipStation Inventory API error: ${response.error}`);
      return NextResponse.json(
        {
          error: `ShipStation Inventory API error: ${response.status}`,
          message: response.status === 401 ? 'Reconnect ShipStation under Integrations' :
                   response.status === 403 ? 'Access denied - check what your ShipStation connection may read' :
                   response.status === 429 ? 'Rate limit exceeded - please try again later' :
                   response.error,
          code: 'API_ERROR',
          status: response.status
        },
        { status: response.status || 502 }
      );
    }

    return NextResponse.json(response.data);
    
  } catch (error) {
    console.error('Error fetching inventory:', error);
    
    if (error instanceof Error && error.message === 'Authentication required') {
      return NextResponse.json({
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      }, { status: 401 });
    }
    
    return NextResponse.json(
      { 
        error: 'Failed to fetch inventory',
        code: 'FETCH_ERROR'
      }, 
      { status: 500 }
    );
  }
}