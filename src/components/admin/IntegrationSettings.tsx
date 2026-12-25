'use client';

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
  Switch
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { notifications } from '@mantine/notifications';
import { 
  IconPlug, 
  IconCheck, 
  IconX, 
  IconAlertCircle,
  IconExternalLink,
  IconChevronDown,
  IconChevronUp
} from '@tabler/icons-react';
import { SaveRefused, type Integration, type IntegrationUpdateData } from './integration';

/** What the card says and asks for one provider. */
interface ProviderCopy {
  name: string;
  description: string;
  icon: typeof IconPlug;
  apiKeyLabel: string;
  apiKeyPlaceholder: string;
  docsUrl: string;
  fields: { key: string; label: string; placeholder: string; description: string }[];
}

interface IntegrationSettingsProps {
  integration: Integration;
  /** Saves. Rejects with {@link SaveRefused} only when nothing was stored; anything else means "unknown". */
  onUpdate: (integrationType: string, data: IntegrationUpdateData) => Promise<unknown>;
  loading?: boolean;
}

/**
 * The card for an integration that is a key and a few fields: Square and PayPal. ShipStation has its own,
 * `ShipStationCard`, and Stripe connects through `StripeConnectCard`.
 *
 * @param props - {@link IntegrationSettingsProps}
 * @returns The card
 */
export function IntegrationSettings({
  integration,
  onUpdate,
  loading = false,
}: IntegrationSettingsProps) {
  const hasCredential = integration.hasApiKey;
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  /** How the last save ended. Cleared by the next edit, so it never describes what is on screen now. */
  const [outcome, setOutcome] = useState<
    { saved: true } | { saved: false; title: string; text: string } | null
  >(null);
  const [isExpanded, setIsExpanded] = useState(integration.isActive); // Start expanded if active, collapsed if inactive
  
  const form = useForm({
    initialValues: {
      apiKey: '',
      webhookUrl: integration.configuration?.webhook_url || '',
      apiSecret: '',  // API secret is stored separately, not in configuration
      endpointUrl: integration.configuration?.api_url || '',
      applicationId: String(integration.configuration?.custom_fields?.application_id || ''),
      clientSecret: String(integration.configuration?.custom_fields?.client_secret || ''),
      isActive: integration.isActive,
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
  
  const integrationConfig: Partial<Record<Integration['integrationType'], ProviderCopy>> = {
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
      ]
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
      ]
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
      ]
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
  
  const handleSubmit = async (values: typeof form.values) => {
    const apiKey = values.apiKey.trim();
    setOutcome(null);
    try {
      await onUpdate(integration.integrationType, {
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
      });
      
      // A stored key has no reason to stay in the page, and an empty field is what "saved" looks like.
      form.setFieldValue('apiKey', '');
      form.resetDirty({ ...values, apiKey: '' });
      setOutcome({ saved: true });
      announce({
        title: 'Saved',
        message: apiKey ? `${config.name} is now using your new key.` : `${config.name} settings saved.`,
        color: 'green',
        icon: <IconCheck style={{ width: rem(18), height: rem(18) }} />,
      });
    } catch (error) {
      const refused = error instanceof SaveRefused;
      const title = refused ? 'Not saved' : 'We couldn’t confirm the save';
      const text = !refused
        ? 'We didn’t get a clear answer from the server, so this may or may not be stored. Choose Save Integration again.'
        : [
            error.message,
            apiKey ? 'Your new key is still in the box above, but we have not stored it.' : 'Nothing was changed.',
            apiKey && integration.hasApiKey ? 'Your store is still using the key you saved before.' : '',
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
                  color={integration.isActive ? 'green' : 'gray'} 
                  variant="light"
                  leftSection={
                    integration.isActive
                      ? <IconCheck style={{ width: rem(12), height: rem(12) }} />
                      : <IconX style={{ width: rem(12), height: rem(12) }} />
                  }
                >
                  {integration.isActive ? 'Active' : 'Inactive'}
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
            {!(integration.isActive && hasCredential) && (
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
            
            <form onSubmit={form.onSubmit(handleSubmit)}>
              <Stack gap="md">
                <Group grow align="flex-end">
                  <PasswordInput
                    label={config.apiKeyLabel}
                    placeholder={config.apiKeyPlaceholder}
                    description={
                      integration.hasApiKey
                        ? 'Leave blank to keep the key you have saved.'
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
                      Test this key
                    </Button>
                  </Box>
                </Group>
                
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
                
                
                {outcome?.saved === false && (
                  <Alert color="red" variant="light" title={outcome.title} icon={<IconAlertCircle size="1rem" />}>
                    {outcome.text}
                  </Alert>
                )}

                <Group justify="space-between">
                  <Group gap="xs" role="status" aria-label={`${config.name} key`}>
                    <Text size="sm" c="dimmed">
                      Saved key:
                    </Text>
                    <Badge 
                      color={hasCredential ? 'green' : 'gray'} 
                      variant="light"
                      tt="none"
                    >
                      {integration.hasApiKey ? (storedKey ?? 'Configured') : 'None'}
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
          </>
        )}
      </Stack>
    </Card>
  );
}