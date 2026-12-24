/** Key, test, sync. Nothing the merchant has to know left unsaid, and nothing claimed that was not checked. */

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SaveRefused, type Integration, type IntegrationUpdateData, type SaveResult } from '@/components/admin/integration';
import type { SignInResult } from '../outcomes';
import { ShipStationCard } from '../ShipStationCard';

const NEW_KEY = 'new-key-that-is-long-enough';
const TEST = '/api/admin/integrations/shipstation/test';
const SYNC = '/api/admin/sync/all';
const DISCONNECT = '/api/admin/integrations/shipstation';
const START = '/api/shipstation/oauth/start';

const unconnected: Integration = {
  integrationType: 'shipstation',
  isActive: false,
  hasApiKey: false,
  configuration: {},
};
const withKey: Integration = {
  ...unconnected,
  isActive: true,
  hasApiKey: true,
  configuration: { apiKeyMasked: '••••••••2f9c' },
};
const signedIn: Integration = { ...withKey, hasApiKey: false, signedIn: true, configuration: {} };

type Save = (data: IntegrationUpdateData) => Promise<SaveResult>;
const saves = (trackingUnconfirmed = false) => jest.fn<Save>(async () => ({ trackingUnconfirmed }));
const failsWith = (error: Error) => jest.fn<Save>(() => Promise.reject(error));

interface Reply {
  status?: number;
  /** Leave out for a reply that is not JSON. */
  body?: unknown;
}
const replies: Record<string, Reply> = {};
const asked = jest.fn<(url: string, init?: RequestInit) => void>();
/** The bodies sent to one route. */
const sentTo = (url: string): unknown[] =>
  asked.mock.calls.filter(([to]) => to === url).map(([, init]) => JSON.parse(String(init?.body ?? 'null')));

const WORKS: Reply = {
  body: { success: true, data: { success: true, message: 'Connected. ShipStation returned 2 warehouses.', details: { status: 200 } } },
};
const fails = (status: number, message: string, suggestion: string): Reply => ({
  body: { success: false, data: { success: false, message, suggestion, details: { status } } },
});
const REJECTED = fails(401, 'ShipStation rejected the API key.', 'Make sure it has not been revoked.');
const UNREACHED = fails(0, 'Could not reach ShipStation.', 'Try again shortly.');

beforeEach(() => {
  asked.mockClear();
  for (const url of Object.keys(replies)) delete replies[url];
  replies['/api/auth/mfa'] = { body: { data: { passkeys: [], totp: true, enrollBlockedBy: null } } };
  replies[TEST] = WORKS;
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    asked(url, init);
    const { status = 200, body } = replies[url] ?? { status: 404, body: { error: 'Not found' } };
    const json = async (): Promise<unknown> => {
      if (body === undefined) throw new SyntaxError('Unexpected token <');
      return body;
    };
    return { ok: status < 400, status, json, clone: () => ({ json }) };
  }) as unknown as typeof fetch;
});

interface Options {
  onSave?: Save;
  signInOffered?: boolean;
  signInResult?: SignInResult | null;
  /** What the server says when the card reads the connection again. */
  refreshed?: Integration;
}

/** Render the card under a parent that keeps what it saves, as the page does. */
const show = (integration: Integration, options: Options = {}) => {
  const { onSave = saves(), signInOffered = false, signInResult = null, refreshed } = options;
  const card = (current: Integration) => (
    <ShipStationCard
      integration={current}
      signInOffered={signInOffered}
      signInResult={signInResult}
      onSave={async (data) => {
        const result = await onSave(data);
        const { apiKey, ...rest } = data;
        rerender(card({ ...current, ...rest, ...(apiKey && { hasApiKey: true, signedIn: false }) }));
        return result;
      }}
      onDisconnected={() => rerender(card(unconnected))}
      onRefresh={async () => {
        if (refreshed) rerender(card(refreshed));
        return refreshed ?? null;
      }}
    />
  );
  const { rerender } = render(card(integration));
  return onSave;
};

const KEY = /ShipStation API key/;
const GOOD = 'Your connection is good';
const field = (): HTMLInputElement => screen.getByLabelText(KEY);
const type = (value: string): void => void fireEvent.change(field(), { target: { value } });
const button = (name: string): HTMLElement => screen.getByRole('button', { name });
const click = (name: string): void => void fireEvent.click(button(name));
const absent = (name: string | RegExp): void => expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
/** Every button a merchant can see, in order. What "More options" holds is not one until it is opened. */
const buttons = (): string[] =>
  screen
    .getAllByRole('button')
    .filter((element) => !element.closest('details'))
    .map((element) => element.getAttribute('aria-label') ?? element.textContent ?? '');
/** Settle what a render sets off, for a check that something is absent. */
const settle = (): Promise<void> => act(async () => {});
/** Open the card on a stored connection and wait for its check. */
const showGood = async (integration = withKey, options: Options = {}): Promise<Save> => {
  const onSave = show(integration, options);
  await screen.findByText(GOOD);
  return onSave;
};

describe('a new connection', () => {
  it('asks for a key, and for nothing else', async () => {
    show(unconnected);
    await settle();
    expect(screen.getByRole('heading', { name: 'Connect ShipStation' })).toBeInTheDocument();
    expect(screen.getByText('Find this in ShipStation under Settings → Account → API Settings.')).toBeInTheDocument();
    expect(field()).not.toHaveFocus();
    expect(buttons()).toEqual(['Paste', 'Show API key', 'Test connection']);
    expect(button('Test connection')).toBeDisabled();
    expect(screen.queryByText('More options')).not.toBeInTheDocument();
    expect(screen.queryByText(/sign in/i)).not.toBeInTheDocument();
    // There is no connection to check.
    expect(sentTo(TEST)).toEqual([]);
  });

  it('tests the key, saves it syncing by itself, then offers the first sync', async () => {
    const onSave = show(unconnected);
    type(` ${NEW_KEY} `);
    click('Test connection');
    expect(await screen.findByText('Connected. ShipStation returned 2 warehouses.')).toBeInTheDocument();
    expect(screen.getByText('ShipStation connected')).toBeInTheDocument();
    expect(sentTo(TEST)).toEqual([{ apiKey: NEW_KEY }]);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith({
      apiKey: NEW_KEY,
      isActive: true,
    });
    expect(screen.queryByLabelText(KEY)).not.toBeInTheDocument();
    expect(buttons()).toEqual(['Not now', 'Sync now']);

    click('Not now');
    expect(await screen.findByText(GOOD)).toBeInTheDocument();
  });

  it('says what came in, and is done', async () => {
    replies[SYNC] = { body: { success: true, data: COUNTS, errors: [], warnings: [], truncated: false } };
    show(unconnected);
    type(NEW_KEY);
    click('Test connection');
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText('Sync complete')).toBeInTheDocument();
    expect(
      screen.getByText('We read 5 products, 4 stock levels, 1 warehouse and 0 locations from ShipStation.')
    ).toBeInTheDocument();
    expect(buttons()).toEqual(['Done']);

    click('Done');
    expect(await screen.findByText(GOOD)).toBeInTheDocument();
  });

  it('says exactly what failed when only some of it came in', async () => {
    replies[SYNC] = {
      body: { success: false, data: COUNTS, errors: ['inventory-warehouses: ShipStation answered 500: down'], warnings: [] },
    };
    show(unconnected);
    type(NEW_KEY);
    click('Test connection');
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Some of the sync didn’t finish');
    expect(alert).toHaveTextContent('We read 5 products');
    expect(alert).toHaveTextContent('Inventory warehouses: ShipStation answered 500: down');
    expect(screen.queryByText('Sync complete')).not.toBeInTheDocument();
    expect(buttons()).toEqual(['Done', 'Sync again']);
  });
});

describe('a key that is not saved', () => {
  const replace = async (options: Options = {}): Promise<Save> => {
    const onSave = await showGood(withKey, options);
    click('Use a new key');
    type(NEW_KEY);
    return onSave;
  };

  it('stays typed when ShipStation rejects it, with the reason above it', async () => {
    const onSave = await replace();
    replies[TEST] = REJECTED;
    click('Test connection');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('ShipStation rejected that key');
    expect(alert).toHaveTextContent('Make sure it has not been revoked. Nothing was saved.');
    expect(alert).toHaveTextContent('Your store is still using the key you saved before.');
    expect(onSave).not.toHaveBeenCalled();
    expect(field()).toHaveValue(NEW_KEY);
    expect(button('Try again')).toBeEnabled();

    // A result belongs to the key that was tested.
    type(`${NEW_KEY}x`);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(button('Test connection')).toBeInTheDocument();
  });

  it('is given the server’s own words where the title does not already say them', async () => {
    replies[TEST] = fails(404, 'ShipStation returned 404 for /v2/warehouses.', 'This account is on the V1 API.');
    show(unconnected);
    type(NEW_KEY);
    click('Test connection');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'ShipStation returned 404 for /v2/warehouses. This account is on the V1 API. Nothing was saved.'
    );
  });

  it('is not called rejected when ShipStation was never reached', async () => {
    replies[TEST] = UNREACHED;
    show(unconnected);
    type(NEW_KEY);
    click('Test connection');
    expect(await screen.findByText('We couldn’t reach ShipStation')).toBeInTheDocument();
    expect(screen.queryByText(/rejected/)).not.toBeInTheDocument();
  });

  it.each([
    ['our own error', { status: 503, body: { success: false, error: 'Keys can’t be read right now' } }, 'Keys can’t be read right now.'],
    ['nothing readable', { status: 502 }, 'We couldn’t reach the server.'],
  ])('is not blamed when the test came back with %s', async (_name, reply, text) => {
    replies[TEST] = reply;
    const onSave = show(unconnected);
    type(NEW_KEY);
    click('Test connection');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('We couldn’t test that key');
    expect(alert).toHaveTextContent(text);
    expect(alert).toHaveTextContent('Nothing was saved.');
    expect(onSave).not.toHaveBeenCalled();
  });

  it('is needed before Enter does anything', async () => {
    const onSave = show(unconnected);
    fireEvent.submit(field().closest('form') as HTMLFormElement);
    await settle();
    expect(sentTo(TEST)).toEqual([]);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('stays typed after a refused save, which says the old one is still in use', async () => {
    await replace({ onSave: failsWith(new SaveRefused('Set up two-step verification to continue.')) });
    click('Test connection');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Not saved');
    expect(alert).toHaveTextContent('Set up two-step verification to continue.');
    expect(alert).toHaveTextContent('Your new key is still in the box below, but we have not stored it.');
    expect(alert).toHaveTextContent('Your store is still using the key you saved before.');
    expect(field()).toHaveValue(NEW_KEY);
  });

  it.each([
    ['never answered', new TypeError('Failed to fetch')],
    ['broke, perhaps after storing it', new Error('Save answered 500')],
  ])('is not said to be unsaved when the server %s', async (_name, error) => {
    await replace({ onSave: failsWith(error) });
    click('Test connection');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('We couldn’t confirm the save');
    expect(alert).not.toHaveTextContent(/still using|not stored|Failed to fetch|500/);
    expect(field()).toHaveValue(NEW_KEY);
  });

  it('is warned about before the page is left, and dropped on cancel', async () => {
    await showGood();
    const leaving = (): Event => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event;
    };
    click('Use a new key');
    expect(screen.getByText('Your store keeps using the key you saved before until the new one works.')).toBeInTheDocument();
    expect(leaving().defaultPrevented).toBe(false);
    type(NEW_KEY);
    expect(leaving().defaultPrevented).toBe(true);

    click('Cancel');
    expect(leaving().defaultPrevented).toBe(false);
    expect(await screen.findByText(GOOD)).toBeInTheDocument();
    click('Use a new key');
    expect(field()).toHaveValue('');
    await settle();
  });

  it('would be lost by setting up a second step, which is said before it is typed', async () => {
    replies['/api/auth/mfa'] = { body: { data: { passkeys: [], totp: false, enrollBlockedBy: 'REAUTH_REQUIRED' } } };
    await showGood();
    expect(screen.queryByText(/Set up two-step verification/)).not.toBeInTheDocument();
    click('Use a new key');
    expect(
      await screen.findByText('Set up two-step verification before you change your ShipStation connection')
    ).toBeInTheDocument();
  });
});

describe('a replaced key', () => {
  it('is connected even when ShipStation was not subscribed to tracking, which can be tried again', async () => {
    const onSave = saves(true);
    show(unconnected, { onSave });
    type(NEW_KEY);
    click('Test connection');
    expect(await screen.findByText('Connected, but tracking may be slower')).toBeInTheDocument();
    expect(button('Sync now')).toBeInTheDocument();

    onSave.mockResolvedValueOnce({ trackingUnconfirmed: false });
    click('Try again');
    expect(await screen.findByText('Tracking confirmed')).toBeInTheDocument();
    expect(onSave.mock.calls[1][0]).toEqual({ isActive: true });
  });
});

describe('an existing connection', () => {
  it('is only called good once ShipStation has answered', async () => {
    let answer: (value: unknown) => void = () => {};
    const { fetch: reply } = global;
    global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
      if (url === TEST) await new Promise((resolve) => (answer = resolve));
      return reply(url, init);
    }) as unknown as typeof fetch;
    show(withKey);
    expect(screen.getByText('Checking your connection…')).toBeInTheDocument();
    expect(screen.queryByText(GOOD)).not.toBeInTheDocument();

    await act(async () => answer(null));
    expect(await screen.findByText(GOOD)).toBeInTheDocument();
    expect(screen.getByText('••••••••2f9c')).toBeInTheDocument();
    // What the store has stored, not a key from the page.
    expect(sentTo(TEST)).toEqual([{}]);
    expect(buttons()).toEqual(['Use a new key', 'Test again']);
    expect(screen.getByText('More options').closest('details')).not.toHaveAttribute('open');
  });

  it('says a rejected key is rejected, and leads with replacing it', async () => {
    replies[TEST] = REJECTED;
    show(withKey);
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('ShipStation rejected your key');
    expect(alert).toHaveTextContent('Make sure it has not been revoked.');
    expect(screen.queryByText(GOOD)).not.toBeInTheDocument();
    expect(buttons()).toEqual(['Test again', 'Use a new key']);

    replies[TEST] = WORKS;
    click('Test again');
    expect(await screen.findByText(GOOD)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it.each([
    ['ShipStation was not reached', UNREACHED, 'We couldn’t reach ShipStation'],
    ['ShipStation was limiting us', fails(429, 'ShipStation is rate-limiting this account.', 'Wait a minute.'), 'ShipStation is rate-limiting us'],
    ['we could not ask', { status: 502 }, 'We couldn’t check your connection'],
  ])('is not called rejected, or good, when %s', async (_name, reply, title) => {
    replies[TEST] = reply;
    show(withKey);
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.getByText(/Your connection is still saved./)).toBeInTheDocument();
    expect(screen.queryByText(/rejected/)).not.toBeInTheDocument();
    expect(screen.queryByText(GOOD)).not.toBeInTheDocument();
    expect(button('Test again')).toBeEnabled();
  });

  it('passes on what a limited plan leaves out', async () => {
    replies[TEST] = { body: { success: true, data: { success: true, message: 'This plan does not include warehouse access.', details: { status: 401 } } } };
    show(withKey);
    expect(await screen.findByText(GOOD)).toBeInTheDocument();
    expect(screen.getByText('This plan does not include warehouse access.')).toBeInTheDocument();
  });
});

const COUNTS = { products: { totalCount: 5 }, inventory: { totalCount: 4 }, warehouses: { totalCount: 1 }, locations: { totalCount: 0 } };

describe('more options', () => {
  const open = (): HTMLElement => {
    fireEvent.click(screen.getByText('More options'));
    return screen.getByText('More options').closest('details') as HTMLElement;
  };

  it('holds everything else', async () => {
    await showGood();
    const options = within(open());
    expect(options.getAllByRole('button').map((element) => element.textContent)).toEqual(['Sync now', 'Disconnect ShipStation']);
  });

  it.each([
    ['was cut short', { truncated: true, warnings: [] }, 'The sync stopped before the end'],
    ['left SKUs unmatched', { truncated: false, warnings: ['MUG-1 is linked twice'] }, '1 ShipStation SKU needs a look'],
  ])('does not call a sync that %s complete', async (_name, rest, title) => {
    replies[SYNC] = { body: { success: true, data: COUNTS, errors: [], ...rest } };
    await showGood();
    open();
    click('Sync now');
    expect(await screen.findByText(title)).toBeInTheDocument();
    for (const warning of rest.warnings) expect(screen.getByText(warning)).toBeInTheDocument();
    expect(screen.queryByText('Sync complete')).not.toBeInTheDocument();
  });

  it.each([
    ['why it never began', { status: 503, body: { success: false, error: 'Saved keys can’t be read' } }, 'Saved keys can’t be read.'],
    ['that nothing was heard back', { status: 504 }, 'We didn’t hear how it ended'],
  ])('passes on %s', async (_name, reply, text) => {
    replies[SYNC] = reply;
    await showGood();
    open();
    click('Sync now');
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    await settle();
  });

  it('blames a key that has stopped working, rather than every part it broke', async () => {
    replies[SYNC] = { status: 500, body: { success: false, data: {}, errors: ['products: 401', 'inventory: 401'], warnings: [] } };
    await showGood();
    open();
    replies[TEST] = REJECTED;
    click('Sync now');
    expect(await screen.findByText('ShipStation rejected your key')).toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  });

  describe('disconnecting', () => {
    beforeEach(() => void jest.spyOn(window, 'confirm').mockReturnValue(true));
    afterEach(() => void jest.restoreAllMocks());

    it('asks first, then goes back to the start', async () => {
      replies[DISCONNECT] = { body: { success: true } };
      await showGood();
      open();
      jest.mocked(window.confirm).mockReturnValueOnce(false);
      click('Disconnect ShipStation');
      expect(asked).not.toHaveBeenCalledWith(DISCONNECT, expect.anything());

      click('Disconnect ShipStation');
      expect(await screen.findByText('ShipStation disconnected')).toBeInTheDocument();
      expect(field()).toBeInTheDocument();
    });

    it.each([
      ['refused', { status: 403, body: { error: 'Ask the store’s owner' } }, 'ShipStation wasn’t disconnected', 'Ask the store’s owner. Nothing was changed.'],
      ['unclear', { status: 500, body: { error: 'Internal server error' } }, 'We couldn’t confirm the disconnect', 'Reload this page'],
    ])('keeps the connection on screen when the answer was %s', async (_name, reply, title, text) => {
      replies[DISCONNECT] = reply;
      await showGood();
      open();
      click('Disconnect ShipStation');
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(title);
      expect(alert).toHaveTextContent(text);
      expect(screen.getByText(GOOD)).toBeInTheDocument();
    });
  });
});

describe('switched off', () => {
  const off: Integration = { ...withKey, isActive: false };

  it('says so, and turns on only when asked', async () => {
    const onSave = show(off);
    expect(screen.getByText('ShipStation is switched off')).toBeInTheDocument();
    expect(buttons()).toEqual(['Turn it on']);
    await settle();
    expect(onSave).not.toHaveBeenCalled();
    expect(sentTo(TEST)).toEqual([]);

    click('Turn it on');
    expect(await screen.findByText('ShipStation is back on')).toBeInTheDocument();
    expect(onSave).toHaveBeenCalledWith({ isActive: true });
    expect(buttons()).toEqual(['Not now', 'Sync now']);
  });

  it('stays off when that fails', async () => {
    show(off, { onSave: failsWith(new SaveRefused('You can’t change this store.')) });
    click('Turn it on');
    expect(await screen.findByRole('alert')).toHaveTextContent('ShipStation is still switched off');
    expect(button('Turn it on')).toBeEnabled();
  });
});

describe('where signing in is offered', () => {
  const offered = { signInOffered: true };

  it('leads with it, with the API key a click behind it', async () => {
    show(unconnected, offered);
    expect(button('Connect with ShipStation')).toBeEnabled();
    expect(screen.queryByLabelText(KEY)).not.toBeInTheDocument();

    click('Use an API key instead');
    expect(field()).toHaveFocus();
    absent('Connect with ShipStation');

    click('Sign in to ShipStation instead');
    expect(button('Connect with ShipStation')).toBeInTheDocument();
    await settle();
  });

  it('shows the server’s reason when it could not start, until something else is done', async () => {
    replies[START] = { status: 409, body: { error: 'ShipStation hasn’t approved us yet.' } };
    show(unconnected, offered);
    click('Connect with ShipStation');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('We couldn’t start the sign-in');
    expect(alert).toHaveTextContent('ShipStation hasn’t approved us yet.');
    expect(sentTo(START)).toEqual([{ returnTo: 'admin' }]);

    click('Use an API key instead');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await settle();
  });

  it('says how a sign-in they came back from went', () => {
    show(unconnected, { ...offered, signInResult: { outcome: 'declined', trackingUnconfirmed: false } });
    expect(screen.getByText(/You chose not to approve RebelShops/)).toBeInTheDocument();
    absent('Sync now');
  });

  it('goes on to the first sync when it worked', () => {
    show(signedIn, { ...offered, signInResult: { outcome: 'connected', trackingUnconfirmed: true } });
    expect(screen.getByText('Connected, but tracking may be slower')).toBeInTheDocument();
    expect(button('Sync now')).toBeInTheDocument();
  });

  it('does not take the address’s word that it worked', () => {
    show(unconnected, { ...offered, signInResult: { outcome: 'connected', trackingUnconfirmed: false } });
    expect(screen.queryByText('ShipStation connected')).not.toBeInTheDocument();
    absent('Sync now');
  });

  it('asks for a reconnect once ShipStation has ended it', () => {
    show({ ...signedIn, needsReconnect: true }, offered);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('ShipStation has signed you out');
    expect(alert).toHaveTextContent('new orders aren’t being sent');
    expect(button('Reconnect ShipStation')).toBeInTheDocument();
    expect(screen.queryByText(GOOD)).not.toBeInTheDocument();
    expect(sentTo(TEST)).toEqual([]);
  });

  const ended = { ...offered, refreshed: { ...signedIn, needsReconnect: true } };
  const asksToReconnect = async (): Promise<void> => {
    expect(await screen.findByRole('button', { name: 'Reconnect ShipStation' })).toBeInTheDocument();
    expect(screen.getAllByRole('alert')).toHaveLength(1);
  };

  it('learns from its check that the sign-in has ended', async () => {
    replies[TEST] = REJECTED;
    show(signedIn, ended);
    await asksToReconnect();
  });

  it('learns from a sync that the sign-in has ended', async () => {
    replies[SYNC] = { status: 500, body: { success: false, data: {}, errors: ['products: signed out'], warnings: [] } };
    await showGood(signedIn, ended);
    click('Sync now');
    await asksToReconnect();
  });
});

it('offers only a key to a store whose sign-in ended where signing in is not offered any more', async () => {
  show({ ...signedIn, needsReconnect: true });
  await settle();
  expect(screen.getByRole('alert')).toHaveTextContent('Your ShipStation connection has ended');
  expect(screen.getByRole('alert')).toHaveTextContent('Connect with an API key to start them again.');
  expect(field()).toBeInTheDocument();
  expect(screen.queryByText(/sign(ed)? (you )?(in|out)|reconnect/i)).not.toBeInTheDocument();
});
