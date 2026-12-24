'use client';

import { fetchWithStepUp } from '@/components/auth/step-up';
import React, { useEffect, useState } from 'react';
import { 
  Stack, 
  Title, 
  Text, 
  Alert
} from '@mantine/core';
import { IconAlertCircle } from '@tabler/icons-react';
import {
  IntegrationSettings,
  SaveRefused,
  type Integration,
  type IntegrationUpdateData,
  type SaveResult,
} from '@/components/admin/IntegrationSettings';
import { IntegrationConfiguration } from '@/types/database';
import { StripeConnectCard } from '@/components/admin/StripeConnectCard';
import { readSignInResult, type SignInResult } from '@/components/shipstation/outcomes';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { PanelSkeleton } from '@/components/admin/AdminSkeletons';

/**
 * An integration row as returned by the API.
 *
 * `integrationType` is the raw column value, which may still hold legacy
 * providers (e.g. `shipengine`) that the UI no longer supports.
 */
interface StoredIntegration {
  id?: string;
  integrationType: string;
  isActive: boolean;
  hasApiKey: boolean;
  signedIn?: boolean;
  needsReconnect?: boolean;
  configuration: IntegrationConfiguration;
  autoSyncEnabled?: boolean;
  autoSyncInterval?: '10min' | '1hour' | '1day';
}

export default function IntegrationsPage() {
  const [integrations, setIntegrations] = useState<Integration[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signInResult, setSignInResult] = useState<SignInResult | null>(null);

  /**
   * Load the integration list.
   *
   * Hoisted out of the mount effect so a disconnect can refresh the cards
   * without a full page reload — the card's state is derived entirely from this
   * response, so a stale list would keep showing Disconnect for something that
   * is already gone.
   */
  const fetchIntegrations = React.useCallback(async () => {
      try {
        
        const response = await fetch('/api/admin/integrations');
        
        if (response.ok) {
          const data = await response.json();
          if (data.success) {
            // Ensure we have all integrations, even if not configured
            const existingIntegrations = data.data.integrations;
            const allIntegrations: Integration[] = [
              {
                integrationType: 'shipstation',
                isActive: false,
                hasApiKey: false,
                configuration: {},
                autoSyncEnabled: false,
                autoSyncInterval: '1hour'
              },
              {
                integrationType: 'stripe',
                isActive: false,
                hasApiKey: false,
                configuration: {},
                autoSyncEnabled: false,
                autoSyncInterval: '1hour'
              },
              {
                integrationType: 'square',
                isActive: false,
                hasApiKey: false,
                configuration: {},
                autoSyncEnabled: false,
                autoSyncInterval: '1hour'
              },
              {
                integrationType: 'paypal',
                isActive: false,
                hasApiKey: false,
                configuration: {},
                autoSyncEnabled: false,
                autoSyncInterval: '1hour'
              }
            ];
            
            // Update with existing data (skip any shipengine integrations)
            existingIntegrations.forEach((existing: StoredIntegration) => {
              // Skip shipengine integrations since we no longer support them
              if (existing.integrationType === 'shipengine') {
                return;
              }

              const index = allIntegrations.findIndex(
                int => int.integrationType === existing.integrationType
              );
              if (index >= 0) {
                allIntegrations[index] = {
                  ...allIntegrations[index],
                  id: existing.id,
                  isActive: existing.isActive,
                  hasApiKey: existing.hasApiKey,
                  signedIn: existing.signedIn,
                  needsReconnect: existing.needsReconnect,
                  configuration: existing.configuration || {},
                  autoSyncEnabled: existing.autoSyncEnabled || false,
                  autoSyncInterval: existing.autoSyncInterval || '1hour'
                };
              }
            });
            
            setIntegrations(allIntegrations);
          } else {
            setError(data.error || 'Failed to load integrations');
          }
        } else {
          setError('Failed to load integrations');
        }
      } catch (err) {
        setError('An error occurred while loading integrations');
        console.error('Integrations error:', err);
      } finally {
        setLoading(false);
      }
  }, []);

  useEffect(() => {
    // Awaited inside the effect rather than called from its body: the state this
    // sets lands after the request resolves, not synchronously on mount.
    void (async () => {
      const returned = readSignInResult(window.location.search);
      if (returned) {
        setSignInResult(returned);
        // Said once. A reload is not another sign-in.
        window.history.replaceState(window.history.state, '', window.location.pathname);
      }
      await fetchIntegrations();
    })();
  }, [fetchIntegrations]);
  
  /** Saves, or rejects as the card's `onUpdate` describes; the card shows why beside its Save button. */
  const handleUpdateIntegration = async (
    integrationType: string,
    data: IntegrationUpdateData
  ): Promise<SaveResult> => {
    setSaving(true);
    
    try {
      
      const response = await fetchWithStepUp('/api/admin/integrations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          integrationType,
          ...data
        })
      }, { unsaved: integrationType === 'shipstation' && data.apiKey ? 'Your new ShipStation key' : 'This change' });
      
      if (response.ok) {
        const responseData = await response.json();
        if (responseData.success) {
          // Update the integration in state
          setIntegrations(prev => prev.map(integration => 
            integration.integrationType === integrationType
              ? {
                  ...integration,
                  ...responseData.data.integration,
                  integrationType: responseData.data.integration.integrationType
                }
              : integration
          ));
          return { trackingUnconfirmed: responseData.data.webhookRegistration?.ok === false };
        } else {
          throw new SaveRefused(responseData.error || 'The server refused the change.');
        }
      } else {
        const failure = await response.json().catch(() => null);
        // A 500 can follow the write, and a gateway's reply has no body of ours: neither is a "no".
        if (!failure?.error || response.status === 500) throw new Error(`Save answered ${response.status}`);
        throw new SaveRefused(failure.error);
      }
    } finally {
      setSaving(false);
    }
  };
  
  if (loading) {
    return (
      <Stack gap="lg">
        <AdminPageHeader title="Integrations" description="Connect the services that feed your store." />
        <PanelSkeleton height={140} label="Loading integrations" />
        <PanelSkeleton height={140} label="Loading integrations" />
      </Stack>
    );
  }
  
  return (
    <Stack gap="lg">
      <AdminPageHeader
        title="Integrations"
        description="Connect your store to the services that handle shipping, payments and inventory."
      />
      
      {error && (
        <Alert
          icon={<IconAlertCircle size="1rem" />}
          color="red"
          variant="light"
        >
          {error}
        </Alert>
      )}
      
      {/* Shipping Integrations */}
      <div>
        <Title order={2} size="h3" mb="md">
          Shipping &amp; Fulfillment
        </Title>
        <Text size="sm" c="dimmed" mb="lg">
          Connect ShipStation to import your catalogue, send orders for fulfilment, and get
          tracking back.
        </Text>
        <Stack gap="lg">
          {integrations
            .filter(integration => ['shipstation'].includes(integration.integrationType))
            .map((integration) => (
              <IntegrationSettings
                key={integration.integrationType}
                integration={integration}
                onUpdate={handleUpdateIntegration}
                onDisconnected={() => {
                  setSignInResult(null);
                  void fetchIntegrations();
                }}
                loading={saving}
                signInResult={signInResult}
              />
            ))}
        </Stack>
      </div>
      
      {/* Payment Integrations */}
      <div>
        <Title order={2} size="h3" mb="md">
          Payment Processing
        </Title>
        <Text size="sm" c="dimmed" mb="lg">
          Choose your payment processors to accept credit cards, digital wallets, and more.
        </Text>
        <Stack gap="lg">
          {/* Stripe is not a stored API key on this platform: payments run on the
              deployment's STRIPE_SECRET_KEY plus a Connect account per store. The
              generic card collected a per-store secret that no payment code read,
              so its "Active" badge was derived from a row with no bearing on
              whether the store could take money. */}
          <StripeConnectCard />

          {integrations
            .filter(integration => ['square', 'paypal'].includes(integration.integrationType))
            .map((integration) => (
              <IntegrationSettings
                key={integration.integrationType}
                integration={integration}
                onUpdate={handleUpdateIntegration}
                onDisconnected={fetchIntegrations}
                loading={saving}
              />
            ))}
        </Stack>
      </div>
    </Stack>
  );
}