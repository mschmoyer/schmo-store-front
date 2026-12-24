'use client';

import { SecondStepNotice } from '@/components/auth/SecondStepNotice';
import { fetchWithStepUp } from '@/components/auth/step-up';
import { useUnsavedChangesWarning } from '@/components/admin/variants/useUnsavedChangesWarning';
import React, { useState } from 'react';
import { 
  Card, 
  TextInput, 
  PasswordInput, 
  Button, 
  Group, 
  Stack, 
  Text, 
  Badge, 
  Alert,
  ThemeIcon,
  Box,
  rem,
  Switch,
  Select,
  Divider,
  Modal
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import { showSyncWarnings } from '@/components/admin/sync-warnings';
import { ShipStationSignInPanel } from '@/components/shipstation/ShipStationSignInPanel';
import type { SignInResult } from '@/components/shipstation/outcomes';
import { 
  IconPlug, 
  IconCheck, 
  IconX, 
  IconAlertCircle,
  IconExternalLink,
  IconRefresh,
  IconChevronDown,
  IconChevronUp
} from '@tabler/icons-react';
import { IntegrationConfiguration } from '@/types/database';

export interface Integration {
  id?: string;
  integrationType: 'shipstation' | 'stripe' | 'square' | 'paypal';
  isActive: boolean;
  hasApiKey: boolean;
  /** Connected by signing in, so there is no key. ShipStation only. */
  signedIn?: boolean;
  /** Signed in once, but the provider has since ended it. */
  needsReconnect?: boolean;
  hasApiSecret?: boolean;
  configuration: IntegrationConfiguration;
  autoSyncEnabled?: boolean;
  autoSyncInterval?: '10min' | '1hour' | '1day';
}

export interface IntegrationUpdateData extends Partial<Integration> {
  /** Omitted when the merchant left the field blank, which keeps the stored key. */
  apiKey?: string;
  apiSecret?: string;
}

/** What a completed save has to add to "Saved". */
export interface SaveResult {
  /** Stored, but subscribing to tracking events failed. An earlier subscription may still be working. */
  trackingUnconfirmed: boolean;
}

/** The server turned a save down and stored nothing. Its message is shown to the merchant. */
export class SaveRefused extends Error {}

interface IntegrationSettingsProps {
  integration: Integration;
  /** Saves. Rejects with {@link SaveRefused} only when nothing was stored; anything else means "unknown". */
  onUpdate: (integrationType: string, data: IntegrationUpdateData) => Promise<SaveResult>;
  /** Called after a successful disconnect so the page can refetch its list. */
  onDisconnected?: () => void;
  loading?: boolean;
  /** How a sign-in the merchant has just come back from went. */
  signInResult?: SignInResult | null;
}

export function IntegrationSettings({
  integration,
  onUpdate,
  onDisconnected,
  loading = false,
  signInResult = null,
}: IntegrationSettingsProps) {
  const signedIn = integration.signedIn === true;
  const hasCredential = integration.hasApiKey || signedIn;
  /** ShipStation is connected by signing in. Its key field is a fallback, shown to whoever uses one or asks. */
  const [showKey, setShowKey] = useState(integration.integrationType !== 'shipstation' || integration.hasApiKey);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  /** How the last save ended. Cleared by the next edit, so it never describes what is on screen now. */
  const [outcome, setOutcome] = useState<
    { saved: true; trackingUnconfirmed: boolean } | { saved: false; title: string; text: string } | null
  >(null);
  const [syncing, setSyncing] = useState({ products: false, inventory: false });
  const [showSyncModal, setShowSyncModal] = useState(signInResult?.outcome === 'connected');
  const [testingStored, setTestingStored] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [isExpanded, setIsExpanded] = useState(integration.isActive || signInResult !== null); // Start expanded if active, collapsed if inactive
  
  const form = useForm({
    initialValues: {
      apiKey: '',
      webhookUrl: integration.configuration?.webhook_url || '',
      apiSecret: '',  // API secret is stored separately, not in configuration
      endpointUrl: integration.configuration?.api_url || '',
      applicationId: String(integration.configuration?.custom_fields?.application_id || ''),
      clientSecret: String(integration.configuration?.custom_fields?.client_secret || ''),
      isActive: integration.isActive,
      autoSyncEnabled: integration.autoSyncEnabled || false,
      autoSyncInterval: integration.autoSyncInterval || '1hour',
    },
    validate: {
      apiKey: (value) => (!value.trim() && !hasCredential ? 'API key is required' : null),
      apiSecret: () => {
        return null;
      },
    },
    onValuesChange: (values, previous) => {
      setOutcome(null);
      if (values.apiKey !== previous.apiKey) setTestResult(null);
    },
  });

  // The field starts empty and is emptied by a save, so anything in it is a key we do not have.
  const typedKey = form.values.apiKey.trim() !== '';
  const unsaved = typedKey ? 'New key not saved' : form.isDirty() ? 'Changes not saved' : null;
  const storedKey = integration.configuration?.apiKeyMasked;

  useUnsavedChangesWarning(
    typedKey,
    'The new key isn’t saved, and leaving this page clears it. Leave anyway?'
  );
  
  const integrationConfig = {
    shipstation: {
      /**
       * Routes backing the header actions. `connectedTest` must verify the
       * *stored* credential — `/api/admin/integrations/test` cannot, because it
       * requires an apiKey in the body, so it only ever proves that a key the
       * merchant just typed works.
       */
      connectedTest: '/api/admin/integrations/shipstation/test',
      disconnect: '/api/admin/integrations/shipstation',
      // One credential now does everything: catalogue and inventory in, orders out
      // over `POST /v2/shipments`, tracking back from `GET /v2/shipments`.
      name: 'ShipStation',
      description:
        'Imports products and inventory, sends your orders for fulfilment, and brings tracking back.',
      icon: IconPlug,
      apiKeyLabel: 'ShipStation API Key',
      apiKeyPlaceholder: 'ukyI...',
      docsUrl: 'https://docs.shipstation.com/',
      fields: [],
      supportsSyncing: true
    },
    stripe: {
      name: 'Stripe',
      description: 'Connect Stripe to process payments securely',
      icon: IconPlug,
      apiKeyLabel: 'Stripe Secret Key',
      apiKeyPlaceholder: 'sk_live_... or sk_test_...',
      docsUrl: 'https://stripe.com/docs/api',
      fields: [
        {
          key: 'webhookUrl',
          label: 'Webhook URL',
          placeholder: 'https://yourstore.com/api/webhooks/stripe',
          description: 'URL for Stripe to send webhook events'
        }
      ],
      supportsSyncing: false
    },
    square: {
      name: 'Square',
      description: 'Accept payments with Square - great for omnichannel businesses',
      icon: IconPlug,
      apiKeyLabel: 'Square Access Token',
      apiKeyPlaceholder: 'sq0atp-...',
      docsUrl: 'https://developer.squareup.com/docs',
      fields: [
        {
          key: 'applicationId',
          label: 'Application ID',
          placeholder: 'sq0idp-...',
          description: 'Your Square application ID'
        }
      ],
      supportsSyncing: false
    },
    paypal: {
      name: 'PayPal',
      description: 'Accept PayPal payments - trusted by customers worldwide',
      icon: IconPlug,
      apiKeyLabel: 'PayPal Client ID',
      apiKeyPlaceholder: 'AY...',
      docsUrl: 'https://developer.paypal.com/docs/api/',
      fields: [
        {
          key: 'clientSecret',
          label: 'Client Secret',
          placeholder: 'EL...',
          description: 'Your PayPal client secret'
        }
      ],
      supportsSyncing: false
    }
  };
  
  const config = integrationConfig[integration.integrationType];
  
  // Handle case where integration type is not found in config
  if (!config) {
    return (
      <Card shadow="sm" padding="lg" radius="md" withBorder>
        <Alert color="red" icon={<IconAlertCircle size="1rem" />}>
          Unknown integration type: {integration.integrationType}
        </Alert>
      </Card>
    );
  }
  
  /** Replaces the last word on this key, so "not saved" never sits beside "saved". */
  const announce = (notice: Parameters<typeof notifications.show>[0]): void => {
    const id = `${integration.integrationType}-key`;
    notifications.hide(id);
    notifications.show({ ...notice, id });
  };

  const handleTest = async () => {
    if (!form.values.apiKey) {
      notifications.show({
        title: 'Error',
        message: 'Please enter an API key first',
        color: 'red',
      });
      return;
    }
    
    setTesting(true);
    setTestResult(null);
    
    try {
      const response = await fetch('/api/admin/integrations/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          integrationType: integration.integrationType,
          apiKey: form.values.apiKey,
        })
      });
      
      const data = await response.json();
      
      if (data.success) {
        setTestResult({
          success: true,
          message: `This key works, but it isn’t saved yet. Choose Save Integration to start using it.${
            integration.hasApiKey
              ? ' Until then your store keeps using the key you saved before.'
              : signedIn
                ? ' Until then your store stays connected by your ShipStation sign-in.'
                : ''
          }`
        });
        announce({
          title: 'This key works',
          message: 'It isn’t saved yet.',
          color: 'green',
          icon: <IconCheck style={{ width: rem(18), height: rem(18) }} />,
        });
      } else {
        setTestResult({
          success: false,
          message: data.error || 'Connection failed'
        });
        notifications.show({
          title: 'Connection Failed',
          message: data.error || 'Failed to connect to the API',
          color: 'red',
        });
      }
    } catch (error) {
      setTestResult({
        success: false,
        message: 'An error occurred while testing the connection'
      });
      notifications.show({
        title: 'Error',
        message: 'An error occurred while testing the connection',
        color: 'red',
      });
      console.error('Test integration error:', error);
    } finally {
      setTesting(false);
    }
  };
  
  /**
   * Whether this card should offer Test and Disconnect rather than Connect.
   *
   * Both need a credential to act on, so an integration that is merely toggled
   * active without a key still shows Connect — offering "Test" with nothing to
   * test would report a failure the merchant cannot act on.
   */
  const endpoints = config as { connectedTest?: string; disconnect?: string };
  const isConnected = integration.isActive && hasCredential;

  /**
   * Verify the credential that is actually stored.
   *
   * Sends no body: the route falls back to the saved key, which is the thing the
   * merchant wants reassurance about. A test that only checks freshly typed
   * input cannot tell them whether the integration is working right now.
   */
  const handleTestStored = async () => {
    if (!endpoints.connectedTest) return;
    setTestingStored(true);
    try {
      const response = await fetch(endpoints.connectedTest, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await response.json();
      const ok = response.ok && data.success !== false;
      notifications.show({
        title: ok ? `${config.name} is working` : `${config.name} test failed`,
        message:
          data.data?.message ??
          data.message ??
          data.error ??
          (ok ? 'The stored credentials still work.' : 'The stored credentials were rejected.'),
        color: ok ? 'green' : 'red',
        icon: ok ? <IconCheck style={{ width: rem(18), height: rem(18) }} /> : undefined,
      });
    } catch {
      notifications.show({
        title: 'Error',
        message: `We couldn't reach the server to test ${config.name}.`,
        color: 'red',
      });
    } finally {
      setTestingStored(false);
    }
  };

  /**
   * Remove the stored credential after an explicit confirmation.
   *
   * Disconnecting stops catalogue sync and order push, so it asks first — this
   * button sits next to Test and a misclick would otherwise silently break
   * fulfilment.
   */
  const handleDisconnect = async () => {
    if (!endpoints.disconnect) return;
    const confirmed = window.confirm(
      `Disconnect ${config.name}?\n\nYour stored credentials are deleted. Catalogue sync stops and new orders are no longer sent for fulfilment until you reconnect.`
    );
    if (!confirmed) return;

    setDisconnecting(true);
    try {
      const response = await fetchWithStepUp(endpoints.disconnect, {
        method: 'DELETE',
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.success === false) {
        notifications.show({
          title: 'Could not disconnect',
          message: data.error ?? 'The server refused the request.',
          color: 'red',
        });
        return;
      }
      notifications.show({
        title: `${config.name} disconnected`,
        message: data.message ?? 'The stored credentials have been removed.',
        color: 'green',
      });
      onDisconnected?.();
    } catch {
      notifications.show({
        title: 'Error',
        message: `We couldn't reach the server to disconnect ${config.name}.`,
        color: 'red',
      });
    } finally {
      setDisconnecting(false);
    }
  };

  const handleSync = async (type: 'products' | 'inventory' | 'all') => {
    if (!isConnected) {
      notifications.show({
        title: 'Error',
        message: 'Integration must be active and configured before syncing',
        color: 'red',
      });
      return;
    }
    
    if (type === 'all') {
      // Handle unified sync - sync products, inventory, warehouses, and locations
      setSyncing({ products: true, inventory: true });
      
      try {
        const response = await fetch('/api/admin/sync/all', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          }
        });
        
        const data = await response.json();
        showSyncWarnings(data);
        
        if (data.success) {
          const { products, inventory, warehouses, locations } = data.data;
          notifications.show({
            title: 'Sync Complete',
            message: `All data synced: ${products?.totalCount || 0} products, ${inventory?.totalCount || 0} inventory items, ${warehouses?.totalCount || 0} warehouses, ${locations?.totalCount || 0} locations`,
            color: 'green',
            icon: <IconCheck style={{ width: rem(18), height: rem(18) }} />,
          });
        } else {
          notifications.show({
            title: 'Sync Failed',
            message: data.error || 'Failed to sync data',
            color: 'red',
          });
        }
      } catch (error) {
        notifications.show({
          title: 'Error',
          message: 'An error occurred while syncing data',
          color: 'red',
        });
        console.error('Sync all error:', error);
      } finally {
        setSyncing({ products: false, inventory: false });
      }
    } else {
      // Handle individual sync types
      setSyncing(prev => ({ ...prev, [type]: true }));
      
      try {
        const response = await fetch(`/api/admin/sync/${type}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          }
        });
        
        const data = await response.json();
        showSyncWarnings(data);
        
        if (data.success) {
          const { addedCount, updatedCount, totalCount } = data.data;
          notifications.show({
            title: 'Sync Complete',
            message: `${type === 'products' ? 'Products' : 'Inventory'} sync completed: ${addedCount} added, ${updatedCount} updated (${totalCount} total)`,
            color: 'green',
            icon: <IconCheck style={{ width: rem(18), height: rem(18) }} />,
          });
        } else {
          notifications.show({
            title: 'Sync Failed',
            message: data.error || `Failed to sync ${type}`,
            color: 'red',
          });
        }
      } catch (error) {
        notifications.show({
          title: 'Error',
          message: `An error occurred while syncing ${type}`,
          color: 'red',
        });
        console.error(`Sync ${type} error:`, error);
      } finally {
        setSyncing(prev => ({ ...prev, [type]: false }));
      }
    }
  };
  
  const handleSyncBoth = async () => {
    try {
      // Sync products first
      await handleSync('products');
      // Then sync inventory
      await handleSync('inventory');
    } catch (error) {
      console.error('Error syncing both:', error);
    }
  };

  const handleSubmit = async (values: typeof form.values) => {
    const apiKey = values.apiKey.trim();
    setOutcome(null);
    try {
      // Check if integration is being enabled for the first time
      const wasInactive = !integration.isActive;
      const willBeActive = values.isActive;
      const willHaveCredential = apiKey || hasCredential;
      const supportsSync = config.supportsSyncing;
      
      const { trackingUnconfirmed } = await onUpdate(integration.integrationType, {
        apiKey: apiKey || undefined,
        apiSecret: String(values.apiSecret || ''),
        configuration: {
          webhook_url: String(values.webhookUrl || ''),
          api_url: String(values.endpointUrl || ''),
          custom_fields: {
            application_id: String(values.applicationId || ''),
            client_secret: String(values.clientSecret || ''),
          },
        },
        isActive: Boolean(values.isActive),
        autoSyncEnabled: Boolean(values.autoSyncEnabled),
        autoSyncInterval: values.autoSyncInterval as '10min' | '1hour' | '1day',
      });
      
      // A stored key has no reason to stay in the page, and an empty field is what "saved" looks like.
      form.setFieldValue('apiKey', '');
      form.resetDirty({ ...values, apiKey: '' });
      setOutcome({ saved: true, trackingUnconfirmed });
      announce({
        title: 'Saved',
        message: apiKey ? `${config.name} is now using your new key.` : `${config.name} settings saved.`,
        color: 'green',
        icon: <IconCheck style={{ width: rem(18), height: rem(18) }} />,
      });
      
      // If integration was just enabled and supports syncing, ask about initial sync
      if (wasInactive && willBeActive && willHaveCredential && supportsSync) {
        setShowSyncModal(true);
      }
    } catch (error) {
      const refused = error instanceof SaveRefused;
      const title = refused ? 'Not saved' : 'We couldn’t confirm the save';
      const text = !refused
        ? 'We didn’t get a clear answer from the server, so this may or may not be stored. Choose Save Integration again.'
        : [
            error.message,
            apiKey ? 'Your new key is still in the box above, but we have not stored it.' : 'Nothing was changed.',
            apiKey && integration.hasApiKey ? 'Your store is still using the key you saved before.' : '',
            apiKey && signedIn ? 'Your store is still connected by your ShipStation sign-in.' : '',
          ].join(' ').trim();
      setOutcome({ saved: false, title, text });
      announce({
        title,
        message: refused && apiKey ? `Your store is not using the new ${config.name} key.` : `Check your ${config.name} settings.`,
        color: 'red',
      });
    }
  };
  
  return (
    <Card shadow="sm" padding="lg" radius="md" withBorder>
      <Stack gap="md">
        <Group justify="space-between" align="flex-start">
          <Group>
            <ThemeIcon variant="light" size="lg">
              <config.icon style={{ width: rem(20), height: rem(20) }} />
            </ThemeIcon>
            <div>
              <Group gap="xs" align="center">
                <Text fw={600} size="lg">
                  {config.name}
                </Text>
                <Badge 
                  color={integration.needsReconnect ? 'red' : integration.isActive ? 'green' : 'gray'} 
                  variant="light"
                  leftSection={
                    integration.isActive && !integration.needsReconnect
                      ? <IconCheck style={{ width: rem(12), height: rem(12) }} />
                      : <IconX style={{ width: rem(12), height: rem(12) }} />
                  }
                >
                  {integration.needsReconnect ? 'Reconnect needed' : integration.isActive ? 'Active' : 'Inactive'}
                </Badge>
                {unsaved && (
                  <Badge color="yellow" variant="light">
                    {unsaved}
                  </Badge>
                )}
              </Group>
              <Text size="sm" c="dimmed">
                {config.description}
              </Text>
            </div>
          </Group>
          
          <Group gap="md">
            {/* A connected integration offers the two things you actually want from
                one: prove it still works, and take it out. Leaving only "Connect"
                on an active card gave a merchant no way to do either. */}
            {isConnected ? (
              <>
                <Button
                  variant="light"
                  color="green"
                  size="sm"
                  loading={testingStored}
                  leftSection={<IconCheck style={{ width: rem(14), height: rem(14) }} />}
                  onClick={handleTestStored}
                >
                  Test
                </Button>
                <Button
                  variant="light"
                  color="red"
                  size="sm"
                  loading={disconnecting}
                  leftSection={<IconX style={{ width: rem(14), height: rem(14) }} />}
                  onClick={handleDisconnect}
                >
                  Disconnect
                </Button>
              </>
            ) : (
              <Button
                variant="filled"
                size="sm"
                leftSection={<IconPlug style={{ width: rem(14), height: rem(14) }} />}
                onClick={() => setIsExpanded(true)}
              >
                Connect
              </Button>
            )}
            
            <Button
              variant="subtle"
              size="sm"
              rightSection={<IconExternalLink style={{ width: rem(14), height: rem(14) }} />}
              onClick={() => window.open(config.docsUrl, '_blank')}
            >
              Docs
            </Button>
            
            {/* Expand/Collapse button */}
            <Button
              variant="subtle"
              size="sm"
              onClick={() => setIsExpanded(!isExpanded)}
              leftSection={
                isExpanded 
                  ? <IconChevronUp style={{ width: rem(14), height: rem(14) }} />
                  : <IconChevronDown style={{ width: rem(14), height: rem(14) }} />
              }
            >
              {isExpanded ? 'Collapse' : 'Expand'}
            </Button>
          </Group>
        </Group>
        
        
        {/* Collapsible configuration section */}
        {isExpanded && (
          <>
            {integration.integrationType === 'shipstation' && (
              <SecondStepNotice
                before={hasCredential ? 'change your ShipStation connection' : 'connect ShipStation'}
                reason="Your orders go to whichever account you connect, so changing it needs a second step."
              />
            )}

            {integration.integrationType === 'shipstation' && (
              <ShipStationSignInPanel
                hasApiKey={integration.hasApiKey}
                signedIn={signedIn}
                needsReconnect={integration.needsReconnect === true}
                result={signInResult}
                keyShown={showKey}
                onShowKey={() => setShowKey(true)}
              />
            )}

            {testResult && (
              <Alert
                color={testResult.success ? 'green' : 'red'}
                icon={
                  testResult.success 
                    ? <IconCheck size="1rem" />
                    : <IconAlertCircle size="1rem" />
                }
                variant="light"
              >
                {testResult.message}
              </Alert>
            )}
            
            {(showKey || hasCredential) && (
            <form onSubmit={form.onSubmit(handleSubmit)}>
              <Stack gap="md">
                {showKey && <Group grow align="flex-end">
                  <PasswordInput
                    label={config.apiKeyLabel}
                    placeholder={config.apiKeyPlaceholder}
                    description={
                      integration.hasApiKey
                        ? 'Leave blank to keep the key you have saved.'
                        : signedIn
                          ? 'Saving a key replaces your ShipStation sign-in.'
                          : undefined
                    }
                    required={!hasCredential}
                    // A key typed over one being saved would be cleared with it.
                    readOnly={loading}
                    autoComplete="off"
                    {...form.getInputProps('apiKey')}
                  />
                  <Box>
                    <Button
                      variant="light"
                      onClick={handleTest}
                      loading={testing}
                      disabled={!form.values.apiKey}
                    >
                      {/* Distinct from the header's Test, which checks the key already
                          stored. This one checks the key being typed, before saving. */}
                      Test this key
                    </Button>
                  </Box>
                </Group>}
                
                <Switch
                  label={`Enable ${config.name} integration`}
                  description="Activate this integration to start using its features"
                  {...form.getInputProps('isActive', { type: 'checkbox' })}
                />
                
                {config.fields.filter(field => field.key !== 'apiSecret').map((field) => {
                  // Use PasswordInput for sensitive fields like secrets
                  const isSecret = field.key.toLowerCase().includes('secret');
                  const InputComponent = isSecret ? PasswordInput : TextInput;
                  
                  return (
                    <InputComponent
                      key={field.key}
                      label={field.label}
                      placeholder={field.placeholder}
                      description={field.description}
                      required={false}
                      {...form.getInputProps(field.key)}
                    />
                  );
                })}
                
                
                {config.supportsSyncing && isConnected && (
                  <>
                    <Divider label="Data Synchronization" labelPosition="center" />
                    
                    <Group justify="space-between" align="flex-start">
                      <Stack gap="xs" style={{ flex: 0, minWidth: '200px' }}>
                        <Button
                          variant="filled"
                          color="ink"
                          leftSection={<IconRefresh size={16} />}
                          onClick={() => handleSync('all')}
                          loading={syncing.products || syncing.inventory}
                          fullWidth
                        >
                          Sync Data
                        </Button>
                        <Text size="xs" c="dimmed" ta="center">
                          Syncs products, inventory, warehouses, and locations
                        </Text>
                      </Stack>
                      
                      <Stack gap="xs" style={{ flex: 1, paddingLeft: '2rem' }}>
                        <Switch
                          label="Enable automatic sync"
                          description="Automatically sync products, inventory, warehouses, and locations at regular intervals"
                          {...form.getInputProps('autoSyncEnabled', { type: 'checkbox' })}
                        />
                        
                        {form.values.autoSyncEnabled && (
                          <Select
                            label="Sync interval"
                            placeholder="Select sync frequency"
                            data={[
                              { value: '10min', label: 'Every 10 minutes' },
                              { value: '1hour', label: 'Every hour' },
                              { value: '1day', label: 'Once per day' }
                            ]}
                            {...form.getInputProps('autoSyncInterval')}
                            style={{ maxWidth: '250px' }}
                          />
                        )}
                      </Stack>
                    </Group>
                  </>
                )}
                
                {outcome?.saved === false && (
                  <Alert color="red" variant="light" title={outcome.title} icon={<IconAlertCircle size="1rem" />}>
                    {outcome.text}
                  </Alert>
                )}

                {outcome?.saved && outcome.trackingUnconfirmed && (
                  <Alert
                    color="yellow"
                    variant="light"
                    title="Saved, but tracking may be slower"
                    icon={<IconAlertCircle size="1rem" />}
                  >
                    We couldn’t confirm that {config.name} will tell us when orders ship, so tracking numbers may
                    wait for a sync. Choose Save Integration to try again. You don’t need to connect again.
                  </Alert>
                )}

                <Group justify="space-between">
                  <Group gap="xs" role="status" aria-label={`${config.name} key`}>
                    <Text size="sm" c="dimmed">
                      {signedIn ? 'Connected by:' : 'Saved key:'}
                    </Text>
                    <Badge 
                      color={hasCredential ? 'green' : 'gray'} 
                      variant="light"
                      tt="none"
                    >
                      {signedIn ? `${config.name} sign-in` : integration.hasApiKey ? (storedKey ?? 'Configured') : 'None'}
                    </Badge>
                    {unsaved ? (
                      <Badge color="yellow" variant="light">
                        {unsaved}
                      </Badge>
                    ) : outcome?.saved ? (
                      <Text size="sm">Saved just now</Text>
                    ) : null}
                  </Group>
                  
                  <Button
                    type="submit"
                    loading={loading}
                    leftSection={<IconCheck style={{ width: rem(16), height: rem(16) }} />}
                  >
                    Save Integration
                  </Button>
                </Group>
              </Stack>
            </form>
            )}
          </>
        )}
      </Stack>
      
      <Modal
        opened={showSyncModal}
        onClose={() => setShowSyncModal(false)}
        title="Initial Data Sync"
        centered
      >
        <Stack gap="md">
          <Text size="sm">
            Your {config.name} integration is now active! Would you like to sync your products and inventory now to get started?
          </Text>
          
          <Group justify="flex-end" gap="sm">
            <Button 
              variant="default" 
              onClick={() => setShowSyncModal(false)}
            >
              Maybe Later
            </Button>
            <Button 
              color="ink"
              onClick={() => {
                setShowSyncModal(false);
                handleSyncBoth();
              }}
              loading={syncing.products || syncing.inventory}
            >
              Yes, Sync Now
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}