/** What the Sync button says about SKUs that did not match. A green toast alone would hide them. */

import { MantineProvider } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { ShipStationSyncButton } from '../ShipStationSyncButton';

jest.mock('@mantine/notifications', () => ({ notifications: { show: jest.fn() } }));

/** Press Sync against a route that answers with these warnings. */
async function press(warnings: string[], credential = { hasApiKey: true, signedIn: false }) {
  global.fetch = jest.fn(async (input: string) => ({
    ok: true,
    json: async () => (String(input).endsWith('/integrations')
      ? { integrations: [{ integrationType: 'shipstation', isActive: true, ...credential }] }
      : { success: true, message: 'Products synced successfully', warnings })
  })) as unknown as typeof fetch;
  render(<MantineProvider><ShipStationSyncButton /></MantineProvider>);
  const button = await screen.findByRole('button', { name: 'Sync from ShipStation' });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
  await waitFor(() => expect(notifications.show).toHaveBeenCalled());
  await waitFor(() => expect(button).toBeEnabled());
  return jest.mocked(notifications.show).mock.calls.map(([shown]) => shown);
}

beforeEach(() => {
  jest.clearAllMocks();
  window.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
});

it('lists everything that needs a look, and leaves it on screen', async () => {
  const shown = await press(['A here is B in ShipStation.', 'two', 'three', 'four', 'five', 'six']);
  const note = shown.find((one) => one.color === 'yellow');
  expect(note).toMatchObject({ title: '6 ShipStation SKUs need a look', autoClose: false });
  render(<MantineProvider>{note?.message}</MantineProvider>);
  expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
    'A here is B in ShipStation.', 'two', 'three', 'four', 'five', 'six']);
});

it('says nothing extra when everything matched', async () => {
  const shown = await press([]);
  expect(shown).toHaveLength(1);
  expect(shown[0]).toMatchObject({ title: 'Sync finished', color: 'green' });
});

it('works for a store that connected by signing in', async () => {
  const shown = await press([], { hasApiKey: false, signedIn: true });
  expect(shown[0]).toMatchObject({ title: 'Sync finished' });
});
