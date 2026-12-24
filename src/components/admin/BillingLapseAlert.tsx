'use client';

import type React from 'react';
import { Alert, Text } from '@mantine/core';
import { IconAlertTriangle } from '@tabler/icons-react';
import type { BillingLapse } from '@/lib/billing/grace';

/** Props for {@link BillingLapseAlert}. */
export interface BillingLapseAlertProps {
  lapse: BillingLapse;
  /** Whether the fix is a new subscription rather than paying for the existing one. */
  canSubscribe: boolean;
  /** An action, such as a link to billing. */
  children?: React.ReactNode;
}

/**
 * Tell a merchant their storefront is going offline, or already has, and what fixes it.
 *
 * Shoppers only see that the shop is closed, so this is the one place the reason is given.
 *
 * @param props - {@link BillingLapseAlertProps}
 * @returns The alert.
 */
export function BillingLapseAlert({
  lapse,
  canSubscribe,
  children,
}: BillingLapseAlertProps): React.ReactElement {
  const date = new Date(lapse.offlineAt).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
  const cause = canSubscribe ? 'Your subscription has ended.' : 'Your last payment didn’t go through.';
  const fix = canSubscribe ? 'Subscribe again' : 'Update your card and pay the open invoice';

  return (
    <Alert
      icon={<IconAlertTriangle size="1rem" />}
      color="red"
      variant="light"
      title={lapse.offline ? 'Your storefront is offline' : `Your storefront goes offline on ${date}`}
    >
      <Text size="sm" mb={children ? 'sm' : 0}>
        {cause} {fix} to {lapse.offline ? 'bring it back' : 'keep it online'}. Your products, orders
        and settings are kept.
      </Text>
      {children}
    </Alert>
  );
}
