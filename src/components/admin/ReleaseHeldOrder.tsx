'use client';

import React, { useState } from 'react';
import { Alert, Button, Group, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconHandStop } from '@tabler/icons-react';

export interface ReleaseHeldOrderProps {
  /** Order UUID. */
  orderId: string;
  /** Why the order is held back, in words for the merchant. */
  reason: string;
  /** Reload the order after releasing. */
  onReleased: () => Promise<void>;
}

/**
 * Says why a paid order is held back from shipping, and releases it once the merchant confirms.
 *
 * @param props - See {@link ReleaseHeldOrderProps}.
 * @returns The notice and its confirmation dialog.
 */
export function ReleaseHeldOrder({ orderId, reason, onReleased }: ReleaseHeldOrderProps): React.ReactElement {
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Release the order and report what actually happened. */
  const release = async (): Promise<void> => {
    setSending(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/release`, { method: 'POST' });
      const result = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        data?: { queued?: boolean };
      } | null;
      if (!response.ok || !result?.success) {
        throw new Error(result?.error ?? `Request failed with status ${response.status}`);
      }
      notifications.show({
        title: 'Order released',
        message: result.data?.queued
          ? 'It is queued to go to ShipStation.'
          : 'Nothing was queued for ShipStation. If you use it, check this order and send it from here.',
        color: result.data?.queued ? 'green' : 'yellow',
      });
      setConfirming(false);
      await onReleased();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The order could not be released.');
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <Alert icon={<IconHandStop size={18} />} color="yellow" variant="light" title="Held back from shipping">
        <Stack gap="sm" align="flex-start">
          <Text size="sm">{reason}</Text>
          <Button size="xs" onClick={() => setConfirming(true)}>
            Release order
          </Button>
        </Stack>
      </Alert>

      <Modal
        opened={confirming}
        onClose={() => {
          if (sending) return;
          setConfirming(false);
          setError(null);
        }}
        title="Release this order?"
        centered
      >
        <Stack gap="md">
          <Text size="sm">{reason}</Text>
          <Text size="sm">
            Releasing says you have checked this and the order can ship. If ShipStation is connected,
            the order is sent there. No money moves, stock is not changed, and it cannot be put back on
            hold. If you cannot fill it, refund it instead.
          </Text>
          {error ? (
            <Alert color="red" variant="light" title="Not released">
              {error}
            </Alert>
          ) : null}
          <Group justify="flex-end" gap="xs">
            <Button variant="default" disabled={sending} onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button disabled={sending} loading={sending} onClick={() => void release()}>
              Yes, release it
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
