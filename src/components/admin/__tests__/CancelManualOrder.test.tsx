import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import type { ShipStationHasIt } from '@/lib/billing/manual-orders/labels';
import { CancelManualOrder } from '../orders/CancelManualOrder';

jest.mock('@mantine/notifications', () => ({ notifications: { show: jest.fn() } }));

/** Open the confirmation for an order the page last knew to be `known`, and answer the cancel with `found`. */
async function open(known: ShipStationHasIt, found: ShipStationHasIt = known) {
  global.fetch = jest.fn(async () => ({
    ok: true, status: 200,
    json: async () => ({ success: true, data: { orderNumber: 'A-1', alreadyCancelled: false, inShipStation: found, stockNotes: [] } }),
  })) as unknown as typeof fetch;
  const user = userEvent.setup();
  render(
    <MantineProvider>
      <CancelManualOrder orderId="o1" orderNumber="A-1" inShipStation={known} onCancelled={async () => {}} />
    </MantineProvider>
  );
  await user.click(screen.getByRole('button', { name: 'Cancel order' }));
  await screen.findByRole('dialog');
  return user;
}

describe('CancelManualOrder', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it.each<[ShipStationHasIt, RegExp]>([
    ['no', /^It will not be sent to ShipStation/],
    ['yes', /^It is already in ShipStation/],
    ['maybe', /failed, but it may have arrived/],
  ])('says before the click whether ShipStation has it: %s', async (known, words) => {
    await open(known);
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(screen.getAllByText(/ShipStation/)).toHaveLength(1);
  });

  it('believes the answer over the page, which may be older than the send', async () => {
    const user = await open('no', 'yes');
    await user.click(screen.getByRole('button', { name: 'Yes, cancel it' }));
    await waitFor(() =>
      expect(notifications.show).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'A-1 cancelled', message: expect.stringContaining('Cancel it there too') })
      )
    );
  });
});
