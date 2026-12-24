'use client';

import * as React from 'react';
import { Alert, Button, Group, Stack, Text } from '@mantine/core';
import { IconAlertCircle, IconCheck, IconPlugConnected } from '@tabler/icons-react';
import { SIGN_IN_COPY, type SignInResult } from './outcomes';
import { useShipStationSignIn } from './useShipStationSignIn';

interface ShipStationSignInPanelProps {
  /** The store is on an API key. */
  hasApiKey: boolean;
  /** The store is signed in. */
  signedIn: boolean;
  /** It was signed in, and ShipStation has ended that. */
  needsReconnect: boolean;
  /** How the sign-in they have just come back from went. */
  result: SignInResult | null;
  /** Whether the API key field is already on screen. */
  keyShown: boolean;
  /** Show the API key field. */
  onShowKey: () => void;
}

/**
 * Connecting ShipStation by signing in, with the API key one step behind it.
 *
 * @param props - {@link ShipStationSignInPanelProps}
 * @returns The part of the ShipStation card above its settings
 */
export function ShipStationSignInPanel({
  hasApiKey,
  signedIn,
  needsReconnect,
  result,
  keyShown,
  onShowKey,
}: ShipStationSignInPanelProps): React.ReactElement {
  const { start, busy, error } = useShipStationSignIn('admin');
  const connected = hasApiKey || signedIn;

  const label = needsReconnect
    ? 'Reconnect ShipStation'
    : signedIn
      ? 'Sign in to a different account'
      : 'Connect with ShipStation';
  const explanation = needsReconnect
    ? null
    : signedIn
      ? 'You’re signed in to ShipStation.'
      : hasApiKey
        ? 'You’re using an API key. Signing in replaces it, so there’s no key to look after.'
        : 'Sign in to ShipStation and approve RebelShops. There’s no key to copy, and we never see your password.';

  return (
    <Stack gap="sm">
      {result && !needsReconnect && (
        <Alert
          color={result.outcome === 'connected' ? 'green' : 'yellow'}
          variant="light"
          title={SIGN_IN_COPY[result.outcome].title}
          icon={result.outcome === 'connected' ? <IconCheck size="1rem" /> : <IconAlertCircle size="1rem" />}
        >
          {SIGN_IN_COPY[result.outcome].text}
          {result.trackingUnconfirmed &&
            ' We couldn’t confirm that it will tell us when orders ship, so tracking numbers may wait for a sync. Choose Save Integration to try again.'}
        </Alert>
      )}

      {needsReconnect && (
        <Alert color="red" variant="light" title="ShipStation has signed you out" icon={<IconAlertCircle size="1rem" />}>
          Products and stock have stopped updating, and new orders aren’t being sent. Reconnect to start
          them again. Orders that didn’t go out are marked on your orders page, where you can send them.
        </Alert>
      )}

      {error && (
        <Alert color="red" variant="light" icon={<IconAlertCircle size="1rem" />}>
          {error}
        </Alert>
      )}

      {explanation && <Text size="sm">{explanation}</Text>}

      <Group gap="sm">
        <Button
          variant={connected && !needsReconnect ? 'light' : 'filled'}
          leftSection={<IconPlugConnected size={16} />}
          loading={busy}
          onClick={() => void start()}
        >
          {label}
        </Button>
        {!keyShown && (
          <Button variant="subtle" onClick={onShowKey}>
            Use an API key instead
          </Button>
        )}
      </Group>
    </Stack>
  );
}
