'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  ActionIcon,
  Alert,
  Button,
  Checkbox,
  Group,
  NumberInput,
  Paper,
  SegmentedControl,
  Select,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from '@mantine/core';
import { IconAlertTriangle, IconTrash } from '@tabler/icons-react';

import { MANUAL_PAYMENT_METHODS, type ManualPaymentMethod } from '@/lib/billing/manual-orders/labels';
import type { SellableItem } from '@/lib/billing/manual-orders/search';
import { formatMoney } from '@/lib/billing/money';

import { ItemPicker } from './ItemPicker';
import { draftProblem, goesToAddress, needsDelivery, type ManualOrderDraft } from './manualOrder';
import styles from './orders.module.css';

const PAID_BY = Object.entries(MANUAL_PAYMENT_METHODS).map(([value, label]) => ({ value, label }));

/** Props for {@link ManualOrderForm}. */
export interface ManualOrderFormProps {
  draft: ManualOrderDraft;
  onChange: (draft: ManualOrderDraft) => void;
  /** Price it. Throws with the reason when it cannot be. */
  onPreview: () => Promise<void>;
}

/**
 * What was sold, to whom, how they get it and how they paid.
 *
 * @param props - {@link ManualOrderFormProps}
 * @returns The form.
 */
export function ManualOrderForm({ draft, onChange, onPreview }: ManualOrderFormProps): React.ReactElement {
  const [error, setError] = useState<string | null>(null);
  const [pricing, setPricing] = useState(false);
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);

  const set = (fields: Partial<ManualOrderDraft>): void => {
    onChange({ ...draft, ...fields });
    setError(null);
  };
  /** A text box for one of the draft's own fields. */
  const box = (name: 'firstName' | 'lastName' | 'phone' | 'line1' | 'line2' | 'city' | 'state' | 'postalCode' | 'country') => ({
    value: draft[name],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => set({ [name]: event.currentTarget.value }),
  });
  const amount = (name: 'discount' | 'shipping' | 'tax') => ({
    value: draft[name],
    onChange: (value: number | string) => set({ [name]: value }),
    prefix: '$',
    decimalScale: 2,
    min: 0,
    max: 9_999_999,
    hideControls: true,
    inputMode: 'decimal' as const,
  });

  const pick = (item: SellableItem): void => {
    const already = draft.lines.some((line) => line.item.variantId === item.variantId);
    set({
      lines: already
        ? draft.lines.map((line) =>
            line.item.variantId === item.variantId ? { item, quantity: (Number(line.quantity) || 0) + 1 } : line
          )
        : [...draft.lines, { item, quantity: 1 }],
    });
  };

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    const problem = draftProblem(draft);
    setError(problem);
    if (problem) return;
    setPricing(true);
    try {
      await onPreview();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The order could not be priced.');
    } finally {
      setPricing(false);
    }
  };

  return (
    <form onSubmit={(event) => void submit(event)} noValidate>
      <Stack gap="lg">
        <Paper withBorder radius="md" p="lg">
          <Stack gap="md">
            <Title order={2} size="h4">
              Products
            </Title>
            <ItemPicker onPick={pick} />
            {draft.lines.length > 0 ? (
              <ul className={styles.lines} aria-label="Products on this order">
                {draft.lines.map(({ item, quantity }) => {
                  const label = [item.name, item.choice].filter(Boolean).join(', ');
                  return (
                    <li key={item.variantId} className={styles.line}>
                      <div className={styles.lineCopy}>
                        <Text size="sm" fw={500}>
                          {label}
                        </Text>
                        <Text size="xs" c="dimmed">
                          {formatMoney(item.unitPriceCents)} each · {item.sku}
                          {item.available === null ? '' : ` · ${item.available} left`}
                        </Text>
                      </div>
                      <NumberInput
                        aria-label={`Quantity of ${label}`}
                        className={styles.quantity}
                        min={1}
                        max={999}
                        allowDecimal={false}
                        inputMode="numeric"
                        value={quantity}
                        onChange={(value) =>
                          set({
                            lines: draft.lines.map((line) =>
                              line.item.variantId === item.variantId ? { item, quantity: value } : line
                            ),
                          })
                        }
                      />
                      <ActionIcon
                        variant="subtle"
                        color="gray"
                        size={40}
                        aria-label={`Remove ${label}`}
                        onClick={() => set({ lines: draft.lines.filter((line) => line.item.variantId !== item.variantId) })}
                      >
                        <IconTrash size={18} />
                      </ActionIcon>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            <Text size="xs" c="dimmed">
              Prices come from your catalog. If you charged less, enter a discount.
            </Text>
          </Stack>
        </Paper>

        <Paper withBorder radius="md" p="lg">
          <Stack gap="md">
            <Title order={2} size="h4">
              Customer
            </Title>
            <SimpleGrid cols={{ base: 1, sm: 2 }}>
              <TextInput label="First name" required maxLength={100} autoComplete="off" {...box('firstName')} />
              <TextInput label="Last name" maxLength={100} autoComplete="off" {...box('lastName')} />
              <TextInput
                label="Email"
                type="email"
                maxLength={255}
                autoComplete="off"
                value={draft.email}
                onChange={(event) => {
                  const email = event.currentTarget.value;
                  set({ email, emailShopper: draft.emailShopper && email.trim() !== '' });
                }}
              />
              <TextInput label="Phone" type="tel" maxLength={20} autoComplete="off" {...box('phone')} />
            </SimpleGrid>
            <Checkbox
              label="Email the customer about this order"
              description={
                draft.email.trim()
                  ? 'A confirmation now, and tracking when it ships.'
                  : 'Enter their email address first. Otherwise they hear nothing from us.'
              }
              disabled={!draft.email.trim()}
              checked={draft.emailShopper}
              onChange={(event) => set({ emailShopper: event.currentTarget.checked })}
            />
          </Stack>
        </Paper>

        <Paper withBorder radius="md" p="lg">
          <Stack gap="md">
            <Title order={2} size="h4">
              Delivery
            </Title>
            {needsDelivery(draft) ? (
              <SegmentedControl
                aria-label="How the customer gets it"
                fullWidth
                value={draft.delivery}
                onChange={(delivery) => set({ delivery: delivery as ManualOrderDraft['delivery'] })}
                data={[
                  { value: 'ship', label: 'Ship it' },
                  { value: 'pickup', label: 'Customer picks it up' },
                ]}
              />
            ) : (
              <Text size="sm">Nothing on this order ships, so it needs no address.</Text>
            )}
            {goesToAddress(draft) ? (
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <TextInput label="Street address" required maxLength={255} autoComplete="off" {...box('line1')} />
                <TextInput label="Apartment or suite" maxLength={255} autoComplete="off" {...box('line2')} />
                <TextInput label="City" required maxLength={100} autoComplete="off" {...box('city')} />
                <TextInput label="State" description="Two letters in the US." required maxLength={100} autoComplete="off" {...box('state')} />
                <TextInput label="ZIP or postal code" required maxLength={20} autoComplete="off" {...box('postalCode')} />
                <TextInput label="Country" description="Two letters, such as US or CA." required maxLength={2} autoComplete="off" {...box('country')} />
              </SimpleGrid>
            ) : null}
          </Stack>
        </Paper>

        <Paper withBorder radius="md" p="lg">
          <Stack gap="md">
            <div>
              <Title order={2} size="h4">
                Payment
              </Title>
              <Text size="sm" c="dimmed">
                Only add orders you have already been paid for. We do not charge the customer.
              </Text>
            </div>
            <Select
              label="How did they pay?"
              placeholder="Choose one"
              required
              data={PAID_BY}
              value={draft.paymentMethod}
              onChange={(method) => set({ paymentMethod: method as ManualPaymentMethod | null })}
              allowDeselect={false}
            />
            <SimpleGrid cols={{ base: 1, sm: goesToAddress(draft) ? 3 : 2 }}>
              <NumberInput label="Discount" {...amount('discount')} />
              {goesToAddress(draft) ? <NumberInput label="Shipping charged" {...amount('shipping')} /> : null}
              <NumberInput label="Tax charged" {...amount('tax')} />
            </SimpleGrid>
            <Text size="xs" c="dimmed">
              We do not work out tax or shipping here. Enter what you charged.
            </Text>
            <Textarea
              label="Note"
              description="For you. The customer does not see it."
              rows={3}
              maxLength={500}
              value={draft.note}
              onChange={(event) => set({ note: event.currentTarget.value })}
            />
          </Stack>
        </Paper>

        {error ? (
          <Alert ref={alert} tabIndex={-1} color="red" icon={<IconAlertTriangle size={16} />} title="Not ready yet">
            {error}
          </Alert>
        ) : null}
        <Group justify="flex-end">
          <Button type="submit" size="md" loading={pricing}>
            Preview order
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
