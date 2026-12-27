'use client';

/**
 * Adding an order the merchant took somewhere else: at a stall, by phone, by invoice.
 *
 * Two steps on one route. The second shows the order as the server priced it, and adds exactly that.
 */

import React, { useCallback, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button, Stack } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconArrowLeft } from '@tabler/icons-react';

import { AdminPageHeader } from '@/components/admin/AdminPageHeader';
import { ManualOrderForm } from '@/components/admin/orders/ManualOrderForm';
import { ManualOrderSummary } from '@/components/admin/orders/ManualOrderSummary';
import { EMPTY_DRAFT, priceOrder } from '@/components/admin/orders/manualOrder';
import { useUnsavedChangesWarning } from '@/components/admin/variants/useUnsavedChangesWarning';
import type { ManualOrderPreview } from '@/lib/billing/manual-orders/preview';

/**
 * The Add order route.
 *
 * @returns The form, then the summary.
 */
export default function AddOrderPage(): React.ReactElement {
  const router = useRouter();
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [preview, setPreview] = useState<ManualOrderPreview | null>(null);
  const [added, setAdded] = useState(false);
  useUnsavedChangesWarning(draft !== EMPTY_DRAFT && !added, 'Leave without adding this order?');

  const price = async (): Promise<void> => setPreview(await priceOrder(draft));
  const finish = useCallback(
    ({ orderId, orderNumber }: { orderId: string; orderNumber: string }) => {
      setAdded(true);
      notifications.show({ title: `${orderNumber} added`, message: 'It is on hold until you release it.', color: 'green' });
      router.push(`/admin/orders/${orderId}`);
    },
    [router]
  );

  return (
    <Stack gap="lg" maw={860}>
      <AdminPageHeader
        title="Add an order"
        description="For a sale you were paid for outside your store, such as in person or by phone."
        actions={
          <Button variant="subtle" leftSection={<IconArrowLeft size={16} />} component={Link} href="/admin/orders">
            Back to orders
          </Button>
        }
      />
      {preview ? (
        <ManualOrderSummary
          key={preview.quoteId}
          preview={preview}
          onChange={() => setPreview(null)}
          onPreviewAgain={price}
          onAdded={finish}
        />
      ) : (
        <ManualOrderForm draft={draft} onChange={setDraft} onPreview={price} />
      )}
    </Stack>
  );
}
