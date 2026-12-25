/** Which way in the wizard shows, as the platform's switch decides. */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { ANONYMOUS_STATE, type OnboardingShipStation } from '../../lib/types';
import type { OnboardingApi, OnboardingApiError } from '../../useOnboarding';
import ShipStationStep from '../ShipStationStep';

const show = (shipstation: Partial<OnboardingShipStation>, refusal: OnboardingApiError | null = null) => {
  const submit = jest.fn<OnboardingApi['submit']>(async () => refusal);
  const api: OnboardingApi = {
    state: { ...ANONYMOUS_STATE, shipstation: { ...ANONYMOUS_STATE.shipstation, ...shipstation } },
    loading: false,
    busy: false,
    error: null,
    clearError: () => {},
    submit,
    navigate: async () => {},
    refresh: async () => {},
  };
  render(<ShipStationStep api={api} />);
  return submit;
};
const KEY = /ShipStation API key/;

it('goes straight to the key, and does not mention signing in, where that is off', async () => {
  const submit = show({ signInOffered: false }, {
    message: 'Not used',
    status: 422,
    check: { status: 'invalid_key', message: 'Check that it is active.', action: 'Try again' },
  });
  expect(screen.queryByRole('button', { name: /sign in|connect with|instead/i })).not.toBeInTheDocument();
  expect(screen.queryByText(/sign in/i)).not.toBeInTheDocument();

  fireEvent.change(screen.getByLabelText(KEY), { target: { value: 'a-key' } });
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Test connection' })));
  expect(submit).toHaveBeenCalledWith('/api/onboarding/shipstation', { apiKey: 'a-key' });
  expect(screen.getByRole('alert')).toHaveTextContent('ShipStation rejected that key');
  expect(screen.getByRole('alert')).toHaveTextContent('Check that it is active.');
  expect(screen.getByLabelText(KEY)).toHaveValue('a-key');
});

it('leads with signing in where that is on, with the key a click behind it', () => {
  show({ signInOffered: true });
  expect(screen.getByRole('button', { name: 'Connect with ShipStation' })).toBeInTheDocument();
  expect(screen.queryByLabelText(KEY)).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Use an API key instead' }));
  expect(screen.getByLabelText(KEY)).toBeInTheDocument();
});

it('offers a new key to a store that is already connected', () => {
  show({ connected: true, signInOffered: false, maskedKey: '••••••••2f9c' });
  expect(screen.getByText('ShipStation connected')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Use a new key' }));
  expect(screen.getByLabelText(KEY)).toBeInTheDocument();
});
