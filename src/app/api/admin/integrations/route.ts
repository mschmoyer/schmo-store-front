import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import { requireAuth } from '@/lib/auth/session';
import { z } from 'zod';
import { requireStepUp } from '@/lib/auth/mfa/policy';
import { isFlagOn } from '@/lib/platform/flags';
import { getIntegration } from '@/lib/shipstation/credentials';
import { ShipStationKeyError } from '@/lib/shipstation/crypto';
import { saveConnection } from '@/lib/shipstation/saveConnection';
import { webhookBaseUrl } from '@/lib/shipstation/webhookRegistration';

const ShipStationUpdateSchema = z.object({
  integrationType: z.literal('shipstation'),
  /** Blank keeps the stored key, so settings can be saved without the merchant finding it again. */
  apiKey: z.string().trim().optional(),
  apiSecret: z.string().trim().optional(),
  configuration: z.record(z.string(), z.unknown()).optional(),
  isActive: z.boolean().optional(),
  autoSyncEnabled: z.boolean().optional(),
  autoSyncInterval: z.enum(['10min', '15min', '30min', '1hour', '4hour', '1day', '24hour']).optional(),
});

/**
 * List this store's integrations, without their credentials.
 *
 * @param request - The inbound request.
 * @returns One entry per stored integration.
 */
export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    
    // Get all integrations for the store
    const result = await db.query(`
      SELECT id, integration_type, is_active, configuration, auto_sync_enabled, auto_sync_interval, api_key_encrypted, api_secret_encrypted,
             oauth_connected_at, oauth_rejected_at, created_at, updated_at
      FROM store_integrations 
      WHERE store_id = $1
      ORDER BY integration_type
    `, [user.storeId]);
    
    const integrations = result.rows.map(row => ({
      id: row.id,
      integrationType: row.integration_type,
      isActive: row.is_active,
      configuration: row.configuration || {},
      hasApiKey: !!row.api_key_encrypted,
      signedIn: row.oauth_connected_at !== null,
      needsReconnect: row.oauth_rejected_at !== null,
      hasApiSecret: !!row.api_secret_encrypted,
      autoSyncEnabled: row.auto_sync_enabled || false,
      autoSyncInterval: row.auto_sync_interval || '1hour',
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
    
    return NextResponse.json({
      success: true,
      data: { integrations, shipStationSignInOffered: await isFlagOn('shipstation_sign_in') }
    });
    
  } catch (error) {
    console.error('Get integrations error:', error);
    
    if (error instanceof Error && error.message === 'Authentication required') {
      return NextResponse.json({
        success: false,
        error: 'Authentication required'
      }, { status: 401 });
    }
    
    return NextResponse.json({
      success: false,
      error: 'Internal server error'
    }, { status: 500 });
  }
}

/**
 * Save a ShipStation API key, or the settings around whatever connects the store now. Signing in does not
 * come through here: see `/api/shipstation/oauth`.
 *
 * ShipStation is the only integration with a key to save: Stripe uses Connect, and Square and PayPal
 * are not built. This route used to accept keys for all four and store them base64-encoded.
 *
 * @param request - JSON body matching {@link ShipStationUpdateSchema}.
 * @returns The integration as the settings card renders it, and how registering its webhooks went (null
 *   when it is switched off).
 */
export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    if (!user.storeId) {
      return NextResponse.json({ success: false, error: 'Store not found' }, { status: 404 });
    }
    const denied = await requireStepUp(user);
    if (denied) return denied;

    const parsed = ShipStationUpdateSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: 'Invalid request data', details: parsed.error.issues },
        { status: 400 }
      );
    }
    const input = parsed.data;
    if (!input.apiKey && !(await getIntegration(user.storeId))?.credential) {
      return NextResponse.json(
        { success: false, error: 'Enter a ShipStation API key.' },
        { status: 400 }
      );
    }

    const registration = await saveConnection(
      {
        storeId: user.storeId,
        apiKey: input.apiKey || undefined,
        apiSecret: input.apiSecret || undefined,
        isActive: input.isActive ?? true,
        autoSyncEnabled: input.autoSyncEnabled,
        autoSyncInterval: input.autoSyncInterval,
        configuration: input.configuration,
      },
      { userId: user.userId, headers: request.headers, baseUrl: webhookBaseUrl(request) }
    );

    const saved = await db.query(
      `SELECT id, integration_type, is_active, configuration, auto_sync_enabled, auto_sync_interval,
              api_secret_encrypted IS NOT NULL AS has_secret, api_key_encrypted IS NOT NULL AS has_key,
              oauth_connected_at IS NOT NULL AS signed_in, oauth_rejected_at IS NOT NULL AS needs_reconnect,
              created_at, updated_at
         FROM store_integrations WHERE store_id = $1 AND integration_type = 'shipstation'`,
      [user.storeId]
    );
    const row = saved.rows[0];
    return NextResponse.json({
      success: true,
      data: {
        integration: {
          id: row.id,
          integrationType: row.integration_type,
          isActive: row.is_active,
          configuration: row.configuration || {},
          hasApiKey: row.has_key,
          signedIn: row.signed_in,
          needsReconnect: row.needs_reconnect,
          hasApiSecret: row.has_secret,
          autoSyncEnabled: row.auto_sync_enabled,
          autoSyncInterval: row.auto_sync_interval,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        },
        // Without the URL: the token in it is half of what authenticates a delivery.
        webhookRegistration: registration && { ok: registration.ok, error: registration.error },
      },
      message: 'ShipStation settings saved.',
    });
  } catch (error) {
    if (error instanceof Error && error.message === 'Authentication required') {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
    }
    if (error instanceof ShipStationKeyError) {
      return NextResponse.json({ success: false, error: error.message }, { status: 503 });
    }
    console.error('Update integration error:', error);
    return NextResponse.json({ success: false, error: 'Internal server error' }, { status: 500 });
  }
}
