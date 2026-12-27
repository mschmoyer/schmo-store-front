'use client';

import React, { useState } from 'react';
import { Alert, Button, Group, List, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';

import type { ShipStationHasIt } from '@/lib/billing/manual-orders/labels';

import { cancelOrder } from './manualOrder';

/** What cancelling here means for ShipStation, by whether it has the order. */
const SHIPSTATION_NOTE: Record<ShipStationHasIt, string> = {
  no: 'It will not be sent to ShipStation.',
  yes: 'It is already in ShipStation. Cancel it there too, or it can still be shipped.',
  maybe:
    'Sending it to ShipStation failed, but it may have arrived. Look for it there, and cancel it if you find it, or it can still be shipped.',
};

/** Props for {@link CancelManualOrder}. */
export interface CancelManualOrderProps {
  orderId: string;
  orderNumber: string;
  inShipStation: ShipStationHasIt;
  /** Reload the order afterwards. */
  onCancelled: () => Promise<void>;
}

/**
 * Cancels an order added by hand, after saying what that does and does not do.
 *
 * @param props - {@link CancelManualOrderProps}
 * @returns The button and its confirmation.
 */
export function CancelManualOrder({
  orderId,
  orderNumber,
  inShipStation,
  onCancelled,
}: CancelManualOrderProps): React.ReactElement {
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = (): void => {
    if (cancelling) return;
    setConfirming(false);
    setError(null);
  };

  const cancel = async (): Promise<void> => {
    setCancelling(true);
    setError(null);
    try {
      // Its own answer, not the page's: the order may have been sent since the page was loaded.
      const { stockNotes, inShipStation: found } = await cancelOrder(orderId);
      notifications.show({
        title: `${orderNumber} cancelled`,
        message: found === 'no' ? '' : SHIPSTATION_NOTE[found],
        color: found === 'no' ? 'green' : 'yellow',
      });
      if (stockNotes.length > 0) {
        // Said once and stored nowhere, so it waits to be read.
        notifications.show({ title: 'Check your stock', message: stockNotes.join(' '), color: 'yellow', autoClose: false });
      }
      setConfirming(false);
      await onCancelled();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The order could not be cancelled.');
    } finally {
      setCancelling(false);
    }
  };

  return (
    <>
      <Button variant="default" onClick={() => setConfirming(true)}>
        Cancel order
      </Button>
      <Modal opened={confirming} onClose={close} title={`Cancel ${orderNumber}?`} centered>
        <Stack gap="md">
          <List size="sm" spacing="xs">
            <List.Item>Its items go back into your stock, and it no longer counts in your sales.</List.Item>
            <List.Item>
              No money moves. If the customer is owed a refund, give it to them the way they paid you.
            </List.Item>
            <List.Item>{SHIPSTATION_NOTE[inShipStation]}</List.Item>
            <List.Item>We do not email the customer.</List.Item>
          </List>
          <Text size="sm">This cannot be undone.</Text>
          {error ? (
            <Alert color="red" variant="light" title="Not cancelled">
              {error}
            </Alert>
          ) : null}
          <Group justify="flex-end" gap="xs">
            <Button variant="default" disabled={cancelling} onClick={close}>
              Keep it
            </Button>
            <Button color="red" loading={cancelling} onClick={() => void cancel()}>
              Yes, cancel it
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
