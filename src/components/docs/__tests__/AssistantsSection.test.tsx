/** What the Integrations page says about connected apps. The end-to-end test covers the real answer. */

import { MantineProvider } from '@mantine/core';
import { render, screen } from '@testing-library/react';
import type { ConnectedApp } from '@/lib/mcp/connected-app';
import { AssistantsSection } from '../AssistantsSection';

const app = (lastUsedAt: string | null): ConnectedApp => ({
  id: String(lastUsedAt),
  name: 'Claude',
  host: 'claude.ai',
  recognised: true,
  scopes: ['orders:read'],
  stores: [],
  connectedAt: '2026-01-01T00:00:00Z',
  expiresAt: '2026-04-01T00:00:00Z',
  lastUsedAt,
  recentCalls: [],
});

/** Draw the section with an answer from the server. */
function draw(status: number, body: unknown): void {
  global.fetch = jest.fn(async () => ({ ok: status === 200, json: async () => body }) as Response);
  render(
    <MantineProvider>
      <AssistantsSection address="https://rebelshops.com/mcp" />
    </MantineProvider>
  );
}

const answer = (...apps: ConnectedApp[]) => ({ success: true, data: { available: true, apps } });

it.each([
  ['none', answer(), 'No apps connected yet.'],
  ['one that has done nothing', answer(app(null)), '1 app connected. Not used yet.'],
])('counts %s', async (_name, body, text) => {
  draw(200, body);
  expect(await screen.findByText(text)).toBeInTheDocument();
});

it('counts several, and dates the one used last', async () => {
  draw(200, answer(app('2026-02-01T12:00:00Z'), app(null), app('2026-03-05T12:00:00Z')));
  expect(await screen.findByText(/^3 apps connected\. Last used .*Mar 5, 2026/)).toBeInTheDocument();
});

it('never says “none” when it could not find out', async () => {
  draw(500, { success: false, error: 'busy' });
  expect(await screen.findByText('We couldn’t check which apps are connected.')).toBeInTheDocument();
});

it('leads to the guide for the same app, and to where apps are disconnected', () => {
  draw(200, answer());
  expect(screen.getByRole('link', { name: 'Full guide' })).toHaveAttribute('href', '/docs/connect?app=claude');
  expect(screen.getByRole('link', { name: 'Manage connected apps' })).toHaveAttribute('href', '/admin/security');
});
