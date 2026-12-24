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
import type { SignInResult } from '@/components/shipstation/outcomes';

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

const unconnected: Integration = { ...connected, hasApiKey: false, configuration: {} };
const signedIn: Integration = { ...unconnected, signedIn: true };

type Save = (type: string, data: IntegrationUpdateData) => Promise<SaveResult>;
const saves = (trackingUnconfirmed = false) => jest.fn<Save>(async () => ({ trackingUnconfirmed }));
const failsWith = (error: Error): Save => () => Promise.reject(error);

const show = (onUpdate: Save, integration = connected, signInResult: SignInResult | null = null) =>
  render(
    <MantineProvider>
      <IntegrationSettings integration={integration} onUpdate={onUpdate} signInResult={signInResult} />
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
  show(onUpdate, unconnected);
  fireEvent.click(screen.getByRole('button', { name: 'Use an API key instead' }));
  fireEvent.submit(field().closest('form') as HTMLFormElement);
  expect(await screen.findByText('API key is required')).toBeInTheDocument();
  expect(onUpdate).not.toHaveBeenCalled();
});

describe('connecting by signing in', () => {
  const button = (name: string): HTMLElement => screen.getByRole('button', { name });

  it('comes first, with the API key a click behind it', async () => {
    show(saves(), unconnected);
    expect(button('Connect with ShipStation')).toBeInTheDocument();
    expect(screen.queryByLabelText(/ShipStation API Key/)).not.toBeInTheDocument();

    fireEvent.click(button('Use an API key instead'));
    expect(field()).toBeInTheDocument();
  });

  it('says why it could not start', async () => {
    show(saves(), unconnected);
    const ask = jest.fn(async (_input: string, _init?: RequestInit) => ({ ok: false, status: 502, json: async () => ({ error: 'Try again in a moment.' }) }));
    global.fetch = ask as unknown as typeof fetch;
    fireEvent.click(button('Connect with ShipStation'));
    expect(await screen.findByText('Try again in a moment.')).toBeInTheDocument();
    expect(ask).toHaveBeenCalledWith(
      '/api/shipstation/oauth/start',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ returnTo: 'admin' }) })
    );
  });

  it('saves settings for a signed-in store without wanting a key', async () => {
    const onUpdate = saves();
    show(onUpdate, signedIn);
    expect(keyStatus()).toHaveTextContent('ShipStation sign-in');
    fireEvent.click(screen.getByLabelText(/Enable ShipStation integration/));
    save();
    await waitFor(() => expect(onUpdate).toHaveBeenCalled());
    expect(onUpdate.mock.calls[0][1]).toMatchObject({ apiKey: undefined, isActive: false });
  });

  it('says a key would replace the sign-in', () => {
    show(saves(), signedIn);
    fireEvent.click(button('Use an API key instead'));
    expect(screen.getByText('Saving a key replaces your ShipStation sign-in.')).toBeInTheDocument();
  });

  it('asks for a reconnect once ShipStation has ended it', () => {
    show(saves(), { ...signedIn, needsReconnect: true });
    expect(screen.getByText('ShipStation has signed you out')).toBeInTheDocument();
    expect(screen.getByText('Reconnect needed')).toBeInTheDocument();
    expect(button('Reconnect ShipStation')).toBeInTheDocument();
  });

  it('says how the sign-in they came back from went', () => {
    show(saves(), unconnected, { outcome: 'declined', trackingUnconfirmed: false });
    expect(screen.getByText(/You chose not to approve RebelShops/)).toBeInTheDocument();
    // Nothing was connected, so there is nothing to sync.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
