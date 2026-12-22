import { NextRequest, NextResponse } from 'next/server';
import { requireAuth } from '@/lib/auth/session';
import { shipStationBaseUrl } from '@/lib/shipstation/baseUrl';
import { getIntegration } from '@/lib/shipstation/credentials';

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    
    const integration = user.storeId ? await getIntegration(user.storeId, { activeOnly: true }) : null;
    if (!integration?.apiKey) {
      return NextResponse.json({
        error: 'ShipStation is not connected',
        message: 'Connect ShipStation under Integrations first.',
        code: 'MISSING_INTEGRATION'
      }, { status: 400 });
    }
    const { apiKey } = integration;
    
    const url = `${shipStationBaseUrl()}/v2/warehouses`;
    

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'api-key': apiKey,
        'Content-Type': 'application/json'
      }
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`ShipStation Warehouses API error: ${response.status} - ${errorText}`);
      
      return NextResponse.json(
        { 
          error: `ShipStation Warehouses API error: ${response.status}`,
          message: response.status === 401 ? 'Invalid API key' : 
                   response.status === 403 ? 'Access denied - check API key permissions' :
                   response.status === 429 ? 'Rate limit exceeded - please try again later' :
                   `API returned ${response.status}: ${response.statusText}`,
          code: 'API_ERROR',
          status: response.status
        }, 
        { status: response.status }
      );
    }

    const data = await response.json();
    
    return NextResponse.json(data);
    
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