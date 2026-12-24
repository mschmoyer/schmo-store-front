import React from 'react';
import { render, screen } from '@testing-library/react';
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
async function openConfirm() {
  const onReleased = jest.fn(async () => {});
  const user = userEvent.setup();
  render(
    <MantineProvider>
      <ReleaseHeldOrder orderId="o1" reason="Only 0 left of Tee (L / Black)." onReleased={onReleased} />
    </MantineProvider>
  );
  await user.click(screen.getByRole('button', { name: 'Release order' }));
  await screen.findByRole('dialog');
  return { user, onReleased };
}

describe('ReleaseHeldOrder', () => {
  it('asks first, and sends nothing until confirmed', async () => {
    const { user } = await openConfirm();
    expect(screen.getByText(/cannot be put back on/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is disabled while sending, then reloads the order', async () => {
    let answer: (value: unknown) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const { user, onReleased } = await openConfirm();
    const yes = screen.getByRole('button', { name: 'Yes, release it' });
    await user.click(yes);
    expect(yes).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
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
