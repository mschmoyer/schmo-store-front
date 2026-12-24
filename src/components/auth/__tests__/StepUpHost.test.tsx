/** The dialog behind a paused request: what it asks, what it says is unsaved, and that it goes away. */

import * as React from 'react';
import { MantineProvider } from '@mantine/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { usePathname } from 'next/navigation';
import { SecondStepNotice } from '../SecondStepNotice';
import { StepUpHost } from '../StepUpHost';
import { fetchWithStepUp } from '../step-up';

jest.mock('next/navigation', () => ({ usePathname: jest.fn() }));
jest.mock('@simplewebauthn/browser', () => ({ browserSupportsWebAuthn: () => false }));

const SAVE = '/api/admin/integrations';
const KEY = 'a-key-nobody-should-write-down';
const DENIED = { status: 403, body: { code: 'MFA_ENROLL_REQUIRED', error: 'Set up two-step verification to continue.' } };

/** The parts of the server these screens talk to. */
let server: { enrolled: boolean; staleSignIn: boolean; saved: string[]; google: string[] };

function answer(url: string, init?: RequestInit): { status: number; body: unknown } {
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  if (url === SAVE) {
    if (!server.enrolled) return DENIED;
    server.saved.push(body.apiKey);
    return { status: 200, body: { success: true } };
  }
  if (url === '/api/auth/mfa') {
    const enrollBlockedBy = server.staleSignIn ? 'REAUTH_REQUIRED' : null;
    return { status: 200, body: { data: { passkeys: [], totp: server.enrolled, enrollBlockedBy } } };
  }
  if (url === '/api/auth/mfa/totp' && init?.method === 'POST') {
    return { status: 200, body: { data: { secret: 'SECRET', qrCode: 'data:image/png;base64,AA==' } } };
  }
  if (url === '/api/auth/mfa/totp') {
    if (body.code !== '123456') return { status: 400, body: { error: 'That code didn’t match.' } };
    server.enrolled = true;
    return { status: 200, body: { data: { backupCodes: ['ONE-CODE', 'TWO-CODE'] } } };
  }
  if (url === '/api/auth/google') {
    server.google.push(body.next);
    return { status: 503, body: { error: 'Not in a test.' } };
  }
  throw new Error(`Unexpected request to ${url}`);
}

const at = (path: string): void => {
  window.history.replaceState(null, '', path);
  jest.mocked(usePathname).mockReturnValue(window.location.pathname);
};

const page = (children?: React.ReactNode): React.ReactElement => (
  <MantineProvider>
    {children}
    <StepUpHost />
  </MantineProvider>
);

const save = (): Promise<Response> =>
  fetchWithStepUp(SAVE, { method: 'POST', body: JSON.stringify({ apiKey: KEY }) }, { unsaved: 'Your new ShipStation key' });

beforeEach(() => {
  server = { enrolled: false, staleSignIn: false, saved: [], google: [] };
  localStorage.clear();
  sessionStorage.clear();
  at('/admin/integrations');
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    const { status, body } = answer(url, init);
    const response = { ok: status < 400, status, json: async () => body };
    return { ...response, clone: () => response };
  }) as unknown as typeof fetch;
});

/** Runs a save and holds its promise in a box, since awaiting the helper would await the save too. */
async function paused(): Promise<{ response: Promise<Response> }> {
  const box: { response: Promise<Response> } = { response: Promise.resolve(null as never) };
  await act(async () => {
    box.response = save();
  });
  await screen.findByRole('dialog');
  return box;
}

it('sets up a first factor in place, then sends the paused request again', async () => {
  render(page());
  const { response } = await paused();
  expect(screen.getByText(/Your new ShipStation key isn’t saved yet/)).toBeInTheDocument();
  // A link to another page is what used to lose the key.
  expect(screen.queryByRole('link')).not.toBeInTheDocument();

  fireEvent.click(await screen.findByRole('button', { name: 'Use an authenticator app' }));
  fireEvent.change(await screen.findByLabelText('Six-digit code'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));

  expect(await screen.findByText('ONE-CODE')).toBeInTheDocument();
  expect(server.saved).toEqual([]);
  // The codes are shown once, so only the button that says they were saved closes this.
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(screen.getByText('ONE-CODE')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'I’ve saved them' }));

  expect((await response).status).toBe(200);
  expect(server.saved).toEqual([KEY]);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it('never writes the typed key to browser storage or the address bar', async () => {
  const setItem = jest.spyOn(Storage.prototype, 'setItem');
  render(page());
  const { response } = await paused();
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
  await response;
  expect(setItem).not.toHaveBeenCalled();
  expect(window.location.href + document.cookie).not.toContain(KEY);
  setItem.mockRestore();
});

it('hands back the refusal, unsent again, when the user backs out', async () => {
  render(page());
  const { response } = await paused();
  fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
  expect((await response).status).toBe(403);
  expect(jest.mocked(fetch).mock.calls.filter(([url]) => url === SAVE)).toHaveLength(1);
});

it('does not follow the user to another page', async () => {
  const { rerender } = render(page());
  const { response } = await paused();
  at('/admin/security');
  rerender(page());
  expect((await response).status).toBe(403);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});

it('says the key will be lost before a trip to Google, and comes back to setup', async () => {
  server.staleSignIn = true;
  at('/admin/integrations?tab=shipping');
  const first = render(page());
  await paused();
  expect(await screen.findByText(/isn’t saved, and signing in leaves this page/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Sign in with Google' }));
  await waitFor(() => expect(server.google).toEqual(['/admin/integrations?tab=shipping&two-step=setup']));
  first.unmount();

  server.staleSignIn = false;
  at(server.google[0]);
  render(page());
  expect(await screen.findByRole('button', { name: 'Use an authenticator app' })).toBeInTheDocument();
  expect(window.location.search).toBe('?tab=shipping');
});

describe('the notice before a save', () => {
  const notice = <SecondStepNotice before="save a ShipStation key" reason="Orders follow the key." />;

  it('warns that an old sign-in means leaving the page, and goes once a factor is added in another tab', async () => {
    server.staleSignIn = true;
    render(page(notice));
    expect(await screen.findByText(/do it before you type anything here/)).toBeInTheDocument();

    server.enrolled = true;
    fireEvent.focus(window);
    await waitFor(() => expect(screen.queryByText(/Set up two-step verification before/)).not.toBeInTheDocument());
  });

  it('offers setup', async () => {
    server.staleSignIn = true;
    render(page(notice));
    fireEvent.click(await screen.findByRole('button', { name: 'Set it up' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it.each([
    ['an account that is set up', { enrolled: true }],
    ['a recent sign-in, which can set up in place when the save asks', { staleSignIn: false }],
  ])('stays away from %s', async (_name, account) => {
    Object.assign(server, account);
    render(page(notice));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await act(async () => undefined);
    expect(screen.queryByText(/Set up two-step verification/)).not.toBeInTheDocument();
  });
});
