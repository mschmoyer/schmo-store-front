/** Whether the card is honest about which ShipStation key is stored, and which is only typed. */

import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  IntegrationSettings,
  SaveRefused,
  type Integration,
  type IntegrationUpdateData,
  type SaveResult,
} from '../IntegrationSettings';

jest.mock('@mantine/notifications', () => ({ notifications: { show: jest.fn(), hide: jest.fn() } }));

const NEW_KEY = 'new-key-that-is-long-enough';
const connected: Integration = {
  integrationType: 'shipstation',
  isActive: true,
  hasApiKey: true,
  configuration: { apiKeyMasked: '••••••••2f9c' },
  autoSyncEnabled: false,
  autoSyncInterval: '1hour',
};

type Save = (type: string, data: IntegrationUpdateData) => Promise<SaveResult>;
const saves = (trackingUnconfirmed = false) => jest.fn<Save>(async () => ({ trackingUnconfirmed }));
const failsWith = (error: Error): Save => () => Promise.reject(error);

const show = (onUpdate: Save, integration = connected) =>
  render(
    <MantineProvider>
      <IntegrationSettings integration={integration} onUpdate={onUpdate} />
    </MantineProvider>
  );
const field = (): HTMLInputElement => screen.getByLabelText(/ShipStation API Key/);
const type = (value: string): void => void fireEvent.change(field(), { target: { value } });
const save = (): void => void fireEvent.click(screen.getByRole('button', { name: 'Save Integration' }));
const keyStatus = (): HTMLElement => screen.getByRole('status', { name: 'ShipStation key' });

beforeEach(() => {
  global.fetch = jest.fn(async (url: string) => ({
    ok: true,
    json: async () =>
      url === '/api/auth/mfa'
        ? { data: { passkeys: [], totp: true, enrollBlockedBy: null } }
        : { success: true, data: { message: 'ShipStation connection successful' } },
  })) as unknown as typeof fetch;
});

it('says a key that passed its test is not saved, and which one is in use', async () => {
  show(saves());
  expect(keyStatus()).toHaveTextContent('••••••••2f9c');
  expect(keyStatus()).not.toHaveTextContent(/not saved/);

  type(NEW_KEY);
  fireEvent.click(screen.getByRole('button', { name: 'Test this key' }));
  expect(await screen.findByText(/This key works, but it isn’t saved yet/)).toHaveTextContent(
    'your store keeps using the key you saved before'
  );
  expect(keyStatus()).toHaveTextContent('••••••••2f9c');
  expect(keyStatus()).toHaveTextContent('New key not saved');

  // A result belongs to the key that was tested.
  type(`${NEW_KEY}x`);
  expect(screen.queryByText(/This key works/)).not.toBeInTheDocument();
});

it('keeps the typed key after a refused save, and says the old one is still in use', async () => {
  show(failsWith(new SaveRefused('Set up two-step verification to continue.')));
  type(NEW_KEY);
  save();
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Not saved');
  expect(alert).toHaveTextContent('Set up two-step verification to continue.');
  expect(alert).toHaveTextContent('Your store is still using the key you saved before.');
  expect(field()).toHaveValue(NEW_KEY);
  expect(keyStatus()).toHaveTextContent('New key not saved');
});

it.each([
  ['never answered', new TypeError('Failed to fetch')],
  ['broke, perhaps after storing it', new Error('Save answered 500')],
])('does not claim to know the result when the server %s', async (_name, error) => {
  show(failsWith(error));
  type(NEW_KEY);
  save();
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('We couldn’t confirm the save');
  expect(alert).not.toHaveTextContent(/still using|Failed to fetch|500/);
});

it('clears the key once it is stored', async () => {
  const onUpdate = saves();
  show(onUpdate);
  type(NEW_KEY);
  save();
  await waitFor(() => expect(keyStatus()).toHaveTextContent('Saved just now'));
  expect(onUpdate).toHaveBeenCalledWith('shipstation', expect.objectContaining({ apiKey: NEW_KEY }));
  expect(field()).toHaveValue('');
  expect(keyStatus()).not.toHaveTextContent(/not saved/);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('says a key is saved even when ShipStation was not subscribed to tracking', async () => {
  show(saves(true));
  type(NEW_KEY);
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('Saved, but tracking may be slower');
  expect(keyStatus()).toHaveTextContent('Saved just now');
  expect(field()).toHaveValue('');
});

it('saves other settings without asking for a stored key again', async () => {
  const onUpdate = saves();
  show(onUpdate);
  fireEvent.click(screen.getByLabelText(/Enable ShipStation integration/));
  expect(keyStatus()).toHaveTextContent('Changes not saved');
  save();
  await waitFor(() => expect(onUpdate).toHaveBeenCalled());
  expect(onUpdate.mock.calls[0][1]).toMatchObject({ apiKey: undefined, isActive: false });
});

it('still needs a key when none is stored', async () => {
  const onUpdate = saves();
  show(onUpdate, { ...connected, hasApiKey: false, configuration: {} });
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  expect(await screen.findByText('API key is required')).toBeInTheDocument();
  expect(onUpdate).not.toHaveBeenCalled();
});
