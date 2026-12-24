import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/session';
import { shipStationFetch } from '@/lib/shipstation/client';
import { getIntegration } from '@/lib/shipstation/credentials';

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    
    const integration = user.storeId ? await getIntegration(user.storeId, { activeOnly: true }) : null;
    if (!integration?.credential) {
      return NextResponse.json({
        error: 'ShipStation is not connected',
        message: 'Connect ShipStation under Integrations first.',
        code: 'MISSING_INTEGRATION'
      }, { status: 400 });
    }
    
    const response = await shipStationFetch('/v2/warehouses', {
      credential: integration.credential,
      operation: 'read warehouses',
      maxAttempts: 2
    });

    if (!response.ok) {
      console.error(`ShipStation Warehouses API error: ${response.error}`);
      return NextResponse.json(
        {
          error: `ShipStation Warehouses API error: ${response.status}`,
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
    console.error('Error fetching warehouses:', error);
    
    if (error instanceof Error && error.message === 'Authentication required') {
      return NextResponse.json({
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      }, { status: 401 });
    }
    
    return NextResponse.json(
      { 
        error: 'Failed to fetch warehouses',
        code: 'FETCH_ERROR'
      }, 
      { status: 500 }
    );
  }
}