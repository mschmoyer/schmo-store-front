'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Alert, Button, Group, List, Paper, Stack, Text, Title } from '@mantine/core';
import { IconAlertTriangle, IconHandStop } from '@tabler/icons-react';

import type { ManualOrderPreview } from '@/lib/billing/manual-orders/preview';
import { MANUAL_PAYMENT_METHODS, NO_PARCEL } from '@/lib/billing/manual-orders/labels';
import { formatMoney } from '@/lib/billing/money';

import { addOrder } from './manualOrder';
import styles from './orders.module.css';

/** Props for {@link ManualOrderSummary}. */
export interface ManualOrderSummaryProps {
  preview: ManualOrderPreview;
  /** Go back to the form, with everything still in it. */
  onChange: () => void;
  /** Price the same order afresh. Throws with the reason when it cannot be. */
  onPreviewAgain: () => Promise<void>;
  onAdded: (order: { orderId: string; orderNumber: string }) => void;
}

/**
 * The order as it will be written, for the merchant to agree to.
 *
 * @param props - {@link ManualOrderSummaryProps}
 * @returns The summary, and the button that adds it.
 */
export function ManualOrderSummary({
  preview,
  onChange,
  onPreviewAgain,
  onAdded,
}: ManualOrderSummaryProps): React.ReactElement {
  const { order, warnings } = preview;
  const { customer, delivery, totals } = order;
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  // It replaced the form, whose button had the focus.
  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  const show = (cents: number): string => formatMoney(cents, order.currency);

  const attempt = async (work: () => Promise<void>): Promise<void> => {
    setAdding(true);
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The order could not be added.');
      setAdding(false);
    }
  };

  const sums: [string, string][] = [['Items', show(totals.subtotalCents)]];
  if (totals.discountCents) sums.push(['Discount', `−${show(totals.discountCents)}`]);
  if (totals.shippingCents) sums.push(['Shipping', show(totals.shippingCents)]);
  if (totals.taxCents) sums.push(['Tax', show(totals.taxCents)]);

  return (
    <Stack gap="lg">
      {warnings.length > 0 ? (
        <Alert color="yellow" icon={<IconAlertTriangle size={16} />} title="Stock">
          <List size="sm" listStyleType="none">
            {warnings.map((warning) => (
              <List.Item key={warning}>{warning}</List.Item>
            ))}
          </List>
        </Alert>
      ) : null}

      <Paper withBorder radius="md" p="lg">
        <Stack gap="md">
          <Title order={2} size="h4" ref={heading} tabIndex={-1}>
            Check this order
          </Title>
          <ul className={styles.lines} aria-label="Products on this order">
            {order.items.map((item) => (
              <li key={item.variantId} className={styles.line}>
                <div className={styles.lineCopy}>
                  <Text size="sm" fw={500}>
                    {[item.name, item.variantTitle].filter(Boolean).join(', ')}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {item.quantity} × {show(item.unitPriceCents)} · {item.sku}
                  </Text>
                </div>
                <Text size="sm" className={styles.amount}>
                  {show(item.lineTotalCents)}
                </Text>
              </li>
            ))}
          </ul>
          <dl className={styles.sums}>
            {sums.map(([label, value]) => (
              <React.Fragment key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </React.Fragment>
            ))}
            <dt className={styles.total}>Total</dt>
            <dd className={styles.total}>{show(totals.totalCents)}</dd>
          </dl>
        </Stack>
      </Paper>

      <Paper withBorder radius="md" p="lg">
        <dl className={styles.sums}>
          <dt>Customer</dt>
          <dd>
            {customer.firstName} {customer.lastName}
          </dd>
          <dt>{delivery.kind === 'ship' ? 'Ship to' : 'Delivery'}</dt>
          <dd>
            {delivery.kind === 'ship'
              ? [
                  delivery.address.addressLine1,
                  delivery.address.addressLine2,
                  delivery.address.city,
                  `${delivery.address.state} ${delivery.address.postalCode}`,
                  delivery.address.country,
                ]
                  .filter(Boolean)
                  .join(', ')
              : NO_PARCEL[delivery.kind].label}
          </dd>
          <dt>Paid by</dt>
          <dd>{MANUAL_PAYMENT_METHODS[order.paymentMethod]}</dd>
          <dt>Emails to the customer</dt>
          <dd>{order.emailsShopper ? `Sent to ${customer.email}` : 'None'}</dd>
          {order.note ? (
            <>
              <dt>Note</dt>
              <dd>{order.note}</dd>
            </>
          ) : null}
        </dl>
      </Paper>

      <Alert color="gray" icon={<IconHandStop size={16} />}>
        <Text size="sm">
          Adding it takes the stock and counts it in your sales. It starts on hold
          {delivery.kind === 'ship' ? ', and nothing goes to ShipStation until you release it.' : ' until you mark it finished.'}
        </Text>
      </Alert>

      {error ? (
        <Alert ref={alert} tabIndex={-1} color="red" icon={<IconAlertTriangle size={16} />} title="Not added">
          <Stack gap="sm" align="flex-start">
            <Text size="sm">{error}</Text>
            <Button variant="default" onClick={() => void attempt(onPreviewAgain)}>
              Preview again
            </Button>
          </Stack>
        </Alert>
      ) : null}
      <Group justify="flex-end">
        <Button variant="default" size="md" disabled={adding} onClick={onChange}>
          Change it
        </Button>
        <Button size="md" loading={adding} onClick={() => void attempt(async () => onAdded(await addOrder(preview.quoteId)))}>
          Add order
        </Button>
      </Group>
    </Stack>
  );
}
