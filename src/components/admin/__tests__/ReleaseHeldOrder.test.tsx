import React from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MantineProvider } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { ReleaseHeldOrder } from '../ReleaseHeldOrder';

jest.mock('@mantine/notifications', () => ({ notifications: { show: jest.fn() } }));

const reply = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
const fetchMock = jest.fn(async (url: string, init?: RequestInit): Promise<unknown> => ({ url, init }));

beforeEach(() => {
  jest.clearAllMocks();
  global.fetch = fetchMock as unknown as typeof fetch;
});

/** Render the notice and open its confirmation. */
async function openConfirm({ manual = false, shippingMethod = null as string | null, open = 'Release order' } = {}) {
  const onReleased = jest.fn(async () => {});
  const user = userEvent.setup();
  render(
    <MantineProvider>
      <ReleaseHeldOrder
        orderId="o1"
        reason="Only 0 left of Tee (L / Black)."
        manual={manual}
        shippingMethod={shippingMethod}
        onReleased={onReleased}
      />
    </MantineProvider>
  );
  await user.click(screen.getByRole('button', { name: open }));
  await screen.findByRole('dialog');
  return { user, onReleased };
}

describe('ReleaseHeldOrder', () => {
  it('asks first, and sends nothing until confirmed', async () => {
    const { user } = await openConfirm();
    expect(screen.getByText(/cannot be put back on hold.*refund it instead/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Not yet' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('points an order added by hand to cancelling, not to a refund', async () => {
    await openConfirm({ manual: true });
    expect(screen.getByText(/cancel it instead/)).toBeInTheDocument();
  });

  it.each([
    ['pickup', 'Mark as picked up'],
    ['none', 'Mark as done'],
  ])('says it finishes an order that never ships (%s), and never says release', async (shippingMethod, open) => {
    fetchMock
      .mockResolvedValueOnce(reply(200, { success: true, data: { lowerInShipStation: [] } }))
      .mockResolvedValueOnce(reply(200, { success: true, data: { queued: false, finished: true } }));
    const { user } = await openConfirm({ manual: true, shippingMethod, open });
    expect(screen.queryByText(/lower/)).toBeNull();
    expect(screen.getByText(/This completes the order/)).toBeInTheDocument();
    expect(screen.queryByText(/releas/i)).toBeNull();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: open }));
    await waitFor(() =>
      expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ title: 'Order completed' }))
    );
  });

  it('says what to lower in ShipStation before it can be finished', async () => {
    let answer: (value: unknown) => void = () => {};
    fetchMock.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    await openConfirm({ manual: true, shippingMethod: 'pickup', open: 'Mark as picked up' });
    const yes = within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark as picked up' });
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/orders/o1/release');
    expect(yes).toBeDisabled();
    answer(reply(200, { success: true, data: { lowerInShipStation: [{ sku: 'TEE-L', name: 'Tee (L)', quantity: 3 }] } }));
    expect(await screen.findByText('First, lower these in ShipStation')).toBeInTheDocument();
    expect(screen.getByRole('listitem')).toHaveTextContent('Tee (L), TEE-L: lower by 3');
    expect(yes).toBeEnabled();
  });

  it('says it does not know, rather than nothing, when that cannot be read', async () => {
    fetchMock.mockResolvedValueOnce(reply(500, { success: false, error: 'No' }));
    await openConfirm({ manual: true, shippingMethod: 'none', open: 'Mark as done' });
    expect(await screen.findByText('Check ShipStation')).toBeInTheDocument();
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Mark as done' })).toBeEnabled();
  });

  it('is disabled while sending, then reloads the order', async () => {
    let answer: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { user, onReleased } = await openConfirm();
    const yes = screen.getByRole('button', { name: 'Yes, release it' });
    await user.click(yes);
    expect(yes).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Not yet' })).toBeDisabled();
    await user.click(yes);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/admin/orders/o1/release', { method: 'POST' });

    answer(reply(200, { success: true, data: { queued: false } }));
    await screen.findByRole('button', { name: 'Release order' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onReleased).toHaveBeenCalledTimes(1);
    expect(notifications.show).toHaveBeenCalledWith(
      expect.objectContaining({ message: expect.stringContaining('Nothing was queued') })
    );
  });

  it('shows the server’s refusal and does not claim a release', async () => {
    fetchMock.mockResolvedValue(reply(409, { success: false, error: 'This order is not being held back.' }));
    const { user, onReleased } = await openConfirm();
    await user.click(screen.getByRole('button', { name: 'Yes, release it' }));
    expect(await screen.findByText('This order is not being held back.')).toBeInTheDocument();
    expect(onReleased).not.toHaveBeenCalled();
    expect(notifications.show).not.toHaveBeenCalled();
  });
});
