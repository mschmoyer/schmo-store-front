/** The dashboard warning: shown for a lapse, and out of the way of the coupon notices otherwise. */

import React from 'react';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { BillingLapseNotice } from '../BillingLapseNotice';

const mockedFetch = global.fetch as ReturnType<typeof jest.fn>;

function renderWith(data: unknown): void {
  mockedFetch.mockResolvedValue({ ok: true, json: async () => ({ success: true, data }) });
  render(
    <MantineProvider>
      <BillingLapseNotice>
        <p>coupon notices</p>
      </BillingLapseNotice>
    </MantineProvider>
  );
}

describe('BillingLapseNotice', () => {
  it('warns before the storefront goes offline, in place of the coupon notices', async () => {
    renderWith({ lapse: { offlineAt: '2027-01-15T12:00:00Z', offline: false }, canSubscribe: false });
    expect(await screen.findByText('Your storefront goes offline on January 15, 2027')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to billing' })).toHaveAttribute('href', '/admin/billing');
    expect(screen.queryByText('coupon notices')).not.toBeInTheDocument();
  });

  it('says so once it is offline', async () => {
    renderWith({ lapse: { offlineAt: '2026-01-15T12:00:00Z', offline: true }, canSubscribe: true });
    expect(await screen.findByText('Your storefront is offline')).toBeInTheDocument();
    expect(screen.getByText(/Subscribe again to bring it back/)).toBeInTheDocument();
  });

  it('leaves the coupon notices alone in good standing', async () => {
    renderWith({ lapse: null, canSubscribe: false });
    expect(await screen.findByText('coupon notices')).toBeInTheDocument();
  });
});
