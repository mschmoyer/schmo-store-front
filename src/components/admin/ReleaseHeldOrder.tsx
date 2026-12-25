'use client';

import React, { useState } from 'react';
import { Alert, Button, Group, List, Modal, Stack, Text } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconHandStop } from '@tabler/icons-react';

import { noParcel, type StockToLower } from '@/lib/billing/manual-orders/labels';

export interface ReleaseHeldOrderProps {
  /** Order UUID. */
  orderId: string;
  /** Why the order is held back, in words for the merchant. */
  reason: string;
  /** Added by hand, so it can be cancelled here rather than refunded. */
  manual: boolean;
  /** `orders.shipping_method`. One that never ships is finished by this, not released. */
  shippingMethod: string | null;
  /** Reload the order after releasing. */
  onReleased: () => Promise<void>;
}

/**
 * Says why a paid order is held back, and releases it once the merchant confirms.
 *
 * @param props - See {@link ReleaseHeldOrderProps}.
 * @returns The notice and its confirmation dialog.
 */
export function ReleaseHeldOrder({
  orderId,
  reason,
  manual,
  shippingMethod,
  onReleased,
}: ReleaseHeldOrderProps): React.ReactElement {
  const finish = noParcel(shippingMethod)?.finish;
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What ShipStation will go on counting. Null while asking, and `unknown` when it could not be read. */
  const [toLower, setToLower] = useState<StockToLower[] | 'unknown' | null>(finish ? null : []);

  /** Open the confirmation, finding out first what finishing the order leaves for the merchant to do. */
  const confirm = async (): Promise<void> => {
    setConfirming(true);
    if (!finish) return;
    setToLower(null);
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/release`);
      const result = await response.json();
      setToLower(response.ok && result?.success ? result.data.lowerInShipStation : 'unknown');
    } catch {
      setToLower('unknown');
    }
  };

  /** Release the order and report what actually happened. */
  const release = async (): Promise<void> => {
    setSending(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/orders/${orderId}/release`, { method: 'POST' });
      const result = (await response.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        data?: { queued?: boolean; finished?: boolean };
      } | null;
      if (!response.ok || !result?.success) {
        throw new Error(result?.error ?? `Request failed with status ${response.status}`);
      }
      const { queued, finished } = result.data ?? {};
      notifications.show(
        finished
          ? { title: 'Order completed', message: '', color: 'green' }
          : {
              title: 'Order released',
              message: queued
                ? 'It is queued to go to ShipStation.'
                : 'Nothing was queued for ShipStation. If you use it, check this order and send it from here.',
              color: queued ? 'green' : 'yellow',
            }
      );
      setConfirming(false);
      await onReleased();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That did not work. Try again.');
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <Alert icon={<IconHandStop size={18} />} color="yellow" variant="light" title={finish ? 'Not finished yet' : 'Held back from shipping'}>
        <Stack gap="sm" align="flex-start">
          <Text size="sm">{reason}</Text>
          <Button size="xs" onClick={() => void confirm()}>
            {finish ?? 'Release order'}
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
        title={finish ? `${finish}?` : 'Release this order?'}
        centered
      >
        <Stack gap="md">
          <Text size="sm">{reason}</Text>
          <Text size="sm">
            {finish
              ? 'This completes the order. Nothing is sent to ShipStation, and it can no longer be cancelled.'
              : `Releasing says you have checked this and the order can ship. If ShipStation is connected, the order is sent there. No money moves, stock is not changed, and it cannot be put back on hold. If you cannot fill it, ${manual ? 'cancel' : 'refund'} it instead.`}
          </Text>
          {toLower === 'unknown' ? (
            <Alert color="yellow" variant="light" title="Check ShipStation">
              We could not check your ShipStation connection. If you count stock there, lower it for these items
              first, or the next sync puts them back on sale.
            </Alert>
          ) : toLower && toLower.length > 0 ? (
            <Alert color="yellow" variant="light" title="First, lower these in ShipStation">
              <Stack gap="xs">
                <Text size="sm">
                  It does not know they were sold. Unless you lower its count, the next sync puts them back on sale.
                </Text>
                <List size="sm" spacing="xs">
                  {toLower.map((item) => (
                    <List.Item key={item.sku}>
                      {item.name}, {item.sku}: lower by {item.quantity}
                    </List.Item>
                  ))}
                </List>
              </Stack>
            </Alert>
          ) : null}
          {error ? (
            <Alert color="red" variant="light" title="Nothing changed">
              {error}
            </Alert>
          ) : null}
          <Group justify="flex-end" gap="xs">
            <Button variant="default" disabled={sending} onClick={() => setConfirming(false)}>
              Not yet
            </Button>
            <Button disabled={sending || toLower === null} loading={sending} onClick={() => void release()}>
              {finish ?? 'Yes, release it'}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
