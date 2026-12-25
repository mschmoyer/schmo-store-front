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
import { IntegrationSettings } from '@/components/admin/IntegrationSettings';
import {
  SaveRefused,
  type Integration,
  type IntegrationUpdateData,
  type SaveResult,
} from '@/components/admin/integration';
import { IntegrationConfiguration } from '@/types/database';
import { StripeConnectCard } from '@/components/admin/StripeConnectCard';
import { ShipStationCard } from '@/components/shipstation/ShipStationCard';
import { readSignInResult, type SignInResult } from '@/components/shipstation/outcomes';
import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { AssistantsSection } from '@/components/docs/AssistantsSection';
import { useAdmin } from '@/contexts/AdminContext';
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

/** What the page needs to draw its cards. */
interface LoadedIntegrations {
  integrations: Integration[];
  /** Whether signing in to ShipStation can work on this deployment. */
  signInOffered: boolean;
}

/**
 * An integration this store has not set up.
 *
 * @param integrationType - Which one.
 * @returns It, as a card expects it.
 */
function blank(integrationType: Integration['integrationType']): Integration {
  return {
    integrationType,
    isActive: false,
    hasApiKey: false,
    configuration: {},
    autoSyncEnabled: false,
    autoSyncInterval: '1hour'
  };
}

/**
 * Read every integration we have a card for, set up or not.
 *
 * @returns The list, and what else the server decides.
 * @throws When the server did not send one.
 */
async function loadIntegrations(): Promise<LoadedIntegrations> {
  const response = await fetch('/api/admin/integrations');
  const body = response.ok ? await response.json() : null;
  if (!body?.success) throw new Error(body?.error || 'Failed to load integrations');

  const stored: StoredIntegration[] = body.data.integrations;
  return {
    integrations: (['shipstation', 'square', 'paypal'] as const).map((integrationType) => ({
      ...blank(integrationType),
      ...stored.find((integration) => integration.integrationType === integrationType),
      integrationType
    })),
    signInOffered: body.data.shipStationSignInOffered === true
  };
}

/**
 * Where a merchant connects shipping and payments.
 *
 * @returns The page
 */
export default function IntegrationsPage() {
  const { user } = useAdmin();
  const [{ integrations, signInOffered }, setLoaded] = useState<LoadedIntegrations>({
    integrations: [],
    signInOffered: false
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [signInResult, setSignInResult] = useState<SignInResult | null>(null);

  /** Replace what we hold about one integration. */
  const setIntegration = (next: Partial<Integration> & Pick<Integration, 'integrationType'>): void =>
    setLoaded((current) => ({
      ...current,
      integrations: current.integrations.map((integration) =>
        integration.integrationType === next.integrationType ? { ...integration, ...next } : integration
      )
    }));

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
      try {
        setLoaded(await loadIntegrations());
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load integrations');
      }
      setLoading(false);
    })();
  }, []);

  /**
   * Read ShipStation's entry again. Says nothing when it cannot: whoever asked has something better to say.
   *
   * @returns It, or null when it could not be read.
   */
  const refreshShipStation = async (): Promise<Integration | null> => {
    try {
      const loaded = await loadIntegrations();
      setLoaded(loaded);
      return loaded.integrations.find(({ integrationType }) => integrationType === 'shipstation') ?? null;
    } catch {
      return null;
    }
  };
  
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
          setIntegration(responseData.data.integration);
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
  
  // Known before the page draws, so it is there from the start, in the same place, or not at all.
  const assistants = user?.mcpAddress ? <AssistantsSection address={user.mcpAddress} /> : null;

  if (loading) {
    return (
      <Stack gap="lg">
        <AdminPageHeader title="Integrations" description="Connect the services that feed your store." />
        {assistants}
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

      {assistants}
      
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
          Your catalog and stock come in from ShipStation, paid orders go out for fulfilment, and tracking
          comes back.
        </Text>
        {integrations
          .filter(integration => integration.integrationType === 'shipstation')
          .map((integration) => (
            <ShipStationCard
              key={integration.integrationType}
              integration={integration}
              signInOffered={signInOffered}
              signInResult={signInResult}
              onSave={(data) => handleUpdateIntegration('shipstation', data)}
              // Taken from the answer rather than read again, so a failed read cannot leave a deleted
              // connection on screen.
              onDisconnected={() => setIntegration({ ...blank('shipstation'), signedIn: false, needsReconnect: false })}
              onRefresh={refreshShipStation}
            />
          ))}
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
                loading={saving}
              />
            ))}
        </Stack>
      </div>
    </Stack>
  );
}