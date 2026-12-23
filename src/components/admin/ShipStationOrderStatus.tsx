'use client';

import React, { useState } from 'react';
import { Alert, Button, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconSend } from '@tabler/icons-react';

export interface ShipStationOrderStatusProps {
  /** Order UUID. */
  orderId: string;
  /** Paid and unshipped, but not in the merchant's ShipStation. */
  notSent: boolean;
  /** Why the push failed, or what to fix on one that succeeded. */
  detail: string | null;
  /** Whether the order reached ShipStation. */
  sent: boolean;
  /** Whether the order still has to go out. */
  unshipped: boolean;
  /** Reload the order after sending. */
  onSent: () => Promise<void>;
}

/**
 * Says when an order needs attention on its way to ShipStation, and offers to send it.
 *
 * A failed push used to be recorded on the order and shown nowhere, so a paid order could sit unsent
 * with nobody told. Renders nothing when there is nothing to do.
 *
 * @param props - See {@link ShipStationOrderStatusProps}.
 * @returns The notice, or null.
 */
export function ShipStationOrderStatus({
  orderId,
  notSent,
  detail,
  sent,
  unshipped,
  onSent,
}: ShipStationOrderStatusProps): React.ReactElement | null {
  const [sending, setSending] = useState(false);

  /** Send the order and report ShipStation's own answer. */
  const send = async (): Promise<void> => {
    setSending(true);
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/push`, { method: 'POST' });
      const result = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
      } | null;
      if (!response.ok || !result?.success) {
        throw new Error(result?.error ?? `Request failed with status ${response.status}`);
      }
      notifications.show({ title: 'Order sent to ShipStation', message: '', color: 'green' });
    } catch (error) {
      notifications.show({
        title: 'ShipStation did not take this order',
        message: error instanceof Error ? error.message : 'Try again in a minute.',
        color: 'red',
      });
    } finally {
      await onSent();
      setSending(false);
    }
  };

  if (notSent) {
    return (
      <Alert
        icon={<IconAlertTriangle size={18} />}
        color="red"
        variant="light"
        title="This order is not in ShipStation"
      >
        <Stack gap="sm" align="flex-start">
          <Text size="sm">{detail ?? 'It has not been sent yet.'}</Text>
          <Button
            size="xs"
            leftSection={<IconSend size={14} />}
            loading={sending}
            onClick={() => void send()}
          >
            Send to ShipStation
          </Button>
        </Stack>
      </Alert>
    );
  }

  if (sent && unshipped && detail) {
    return (
      <Alert
        icon={<IconAlertTriangle size={18} />}
        color="yellow"
        variant="light"
        title="Check this order in ShipStation"
      >
        <Text size="sm">{detail}</Text>
      </Alert>
    );
  }

  return null;
}
