'use client';

import * as React from 'react';
import { SecondStepNotice } from '@/components/auth/SecondStepNotice';
import type { Integration, IntegrationUpdateData, SaveResult } from '@/components/admin/integration';
import { useUnsavedChangesWarning } from '@/components/admin/variants/useUnsavedChangesWarning';
import { STEPS } from '@/components/onboarding/lib/steps';
import { Button, Spinner } from '@/components/ui';
import { Banner, Panel, StepNavigation, type StepNavigationProps } from '@/components/wizard';
import {
  BACK_ON,
  TRACKING_CONFIRMED,
  TRACKING_UNCONFIRMED,
  checkFailedNotice,
  classifyTest,
  isRejected,
  keyFailedNotice,
  saveFailedNotice,
  signInNotice,
  syncNotices,
  type ConnectionTestAnswer,
  type Notice,
} from './notices';
import { SIGN_IN_NOT_STARTED, type SignInResult } from './outcomes';
import { disconnect, syncEverything, testConnection } from './requests';
import { ShipStationConnect, type ConnectMethod } from './ShipStationConnect';
import { ShipStationConnected } from './ShipStationConnected';
import { ShipStationOptions } from './ShipStationOptions';
import { useShipStationSignIn } from './useShipStationSignIn';
import styles from './ShipStationCard.module.css';

export interface ShipStationCardProps {
  integration: Integration;
  /** Whether merchants can sign in to ShipStation here. When they cannot, the card does not mention it. */
  signInOffered: boolean;
  /** How the sign-in they have just come back from went. */
  signInResult: SignInResult | null;
  /** Saves. Rejects with `SaveRefused` only when nothing was stored; anything else means "unknown". */
  onSave: (data: IntegrationUpdateData) => Promise<SaveResult>;
  /** The connection is gone from the server. */
  onDisconnected: () => void;
  /** Read the connection again, because a failure can be how we learn that it has ended. */
  onRefresh: () => Promise<Integration | null>;
}

/**
 * Where the merchant is: at rest, or part way through connecting. `home` shows whatever the connection's own
 * state calls for; the others follow each other.
 */
type Beat = 'home' | 'key' | 'sync' | 'synced';

/** What is under way. One at a time. */
type Task = 'connect' | 'sync' | 'settings' | 'disconnect';

/**
 * The ShipStation card on the Integrations page: put a key in, test it, sync. After that it says whether the
 * connection works, and keeps the rest behind "More options".
 *
 * One thing to do at a time, and whatever the merchant has to know is a banner that stays put.
 *
 * @param props - {@link ShipStationCardProps}
 * @returns The card
 */
export function ShipStationCard({
  integration,
  signInOffered,
  signInResult,
  onSave,
  onDisconnected,
  onRefresh,
}: ShipStationCardProps): React.ReactElement {
  const signedIn = integration.signedIn === true;
  const connected = integration.hasApiKey || signedIn;
  const signedOut = connected && integration.needsReconnect === true;
  // The address is only a hint: nobody is told they are connected when the server says otherwise.
  const cameBack = signInResult && (connected || signInResult.outcome !== 'connected') ? signInResult : null;

  const [beat, setBeat] = React.useState<Beat>(cameBack?.outcome === 'connected' ? 'sync' : 'home');
  const [notices, setNotices] = React.useState<Notice[]>(cameBack ? [signInNotice(cameBack)] : []);
  const [task, setTask] = React.useState<Task | null>(null);
  const [apiKey, setApiKey] = React.useState('');
  const [choseKey, setChoseKey] = React.useState(false);
  /** How the last key failed. */
  const [failure, setFailure] = React.useState<string | null>(null);
  const [synced, setSynced] = React.useState(false);
  /** ShipStation's answer about the stored connection. Undefined until there is one. */
  const [check, setCheck] = React.useState<ConnectionTestAnswer | null | undefined>(undefined);
  /** Goes up to ask again. */
  const [checks, setChecks] = React.useState(0);
  const signIn = useShipStationSignIn('admin');

  const view =
    !connected || signedOut || beat === 'key' ? 'connect' : !integration.isActive ? 'off' : beat;
  const method: ConnectMethod = choseKey || !signInOffered ? 'key' : 'signIn';
  const typedKey = apiKey.trim();
  const busy = task !== null || signIn.busy;
  const current = signedIn ? 'the connection it already has' : 'the key you saved before';
  const stillUsing = connected && !signedOut ? `Your store is still using ${current}.` : '';

  useUnsavedChangesWarning(
    typedKey !== '',
    'The new key isn’t saved, and leaving this page clears it. Leave anyway?'
  );

  const settleCheck = React.useEffectEvent((answer: ConnectionTestAnswer | null) => {
    setCheck(answer);
    if (!answer?.success && signedIn) void onRefresh();
  });
  const atHome = view === 'home';
  React.useEffect(() => {
    if (!atHome) return;
    let wanted = true;
    void testConnection().then((answer) => {
      if (wanted) settleCheck(answer);
    });
    return () => {
      wanted = false;
    };
  }, [atHome, checks]);

  /** Start something, taking down what the last thing left behind. */
  const begin = (next: Task | null): void => {
    setTask(next);
    setNotices([]);
    setFailure(null);
  };

  /** Ask ShipStation about the stored connection again. */
  const recheck = (): void => {
    setCheck(undefined);
    setChecks((count) => count + 1);
  };

  /** Move on. A key half typed goes, and what we knew about the connection may no longer be so. */
  const go = (next: Beat, key = false): void => {
    begin(null);
    setApiKey('');
    setBeat(next);
    setChoseKey(key);
    setCheck(undefined);
  };

  const startSignIn = async (): Promise<void> => {
    if (busy) return;
    begin(null);
    const refusal = await signIn.start();
    if (refusal) setNotices([{ tone: 'danger', title: SIGN_IN_NOT_STARTED, text: refusal }]);
  };

  /** Test the typed key, then save it. The route that saves does not test, so the order is ours to keep. */
  const connectWithKey = async (): Promise<void> => {
    // Enter submits the form, whatever the button allows.
    if (!typedKey || busy) return;
    begin('connect');
    const test = await testConnection(typedKey);
    if (!test?.success) {
      setFailure(classifyTest(test) ?? 'untested');
      setNotices([keyFailedNotice(test, stillUsing)]);
      setTask(null);
      return;
    }
    // The save makes the store connected before it returns, and that must not pass through `home`.
    if (beat === 'home') setBeat('sync');
    try {
      const { trackingUnconfirmed } = await onSave({ apiKey: typedKey, isActive: true });
      go('sync');
      setNotices([
        trackingUnconfirmed
          ? TRACKING_UNCONFIRMED
          : { tone: 'success', title: 'ShipStation connected', text: test.data?.message ?? 'Your key works.' },
      ]);
    } catch (error) {
      setFailure('unsaved');
      setNotices([
        saveFailedNotice(
          error,
          'Not saved',
          `Your new key is still in the box below, but we have not stored it. ${stillUsing}`.trim()
        ),
      ]);
    }
    setTask(null);
  };

  /**
   * Save something about a connection without touching its credential. Any save also subscribes to tracking
   * events again, so saving nothing new is how that is retried.
   *
   * @param change - What to change.
   * @param refusedTitle - What to call it when the server says no.
   * @returns How it went, or null when it was not saved.
   */
  const saveSettings = async (change: IntegrationUpdateData, refusedTitle: string): Promise<SaveResult | null> => {
    if (busy) return null;
    begin('settings');
    try {
      const saved = await onSave({ isActive: integration.isActive, ...change });
      if (saved.trackingUnconfirmed) setNotices([TRACKING_UNCONFIRMED]);
      return saved;
    } catch (error) {
      setNotices([saveFailedNotice(error, refusedTitle, 'Nothing was changed.')]);
      return null;
    } finally {
      setTask(null);
    }
  };

  const turnOn = async (): Promise<void> => {
    setBeat('sync');
    const saved = await saveSettings({ isActive: true }, 'ShipStation is still switched off');
    if (!saved) return;
    go('sync');
    setNotices(saved.trackingUnconfirmed ? [BACK_ON, TRACKING_UNCONFIRMED] : [BACK_ON]);
  };

  const retryTracking = async (): Promise<void> => {
    const saved = await saveSettings({}, 'We couldn’t try that again');
    if (saved && !saved.trackingUnconfirmed) setNotices([TRACKING_CONFIRMED]);
  };

  const sync = async (): Promise<void> => {
    if (busy) return;
    begin('sync');
    const answer = await syncEverything();
    const finished = answer?.success === true;
    // Being signed out has a banner of its own, which says more than the parts that failed.
    const ended = !finished && signedIn && (await onRefresh())?.needsReconnect === true;
    setSynced(finished);
    setNotices(ended ? [] : syncNotices(answer));
    if (view !== 'home') setBeat('synced');
    else if (!finished && !ended) recheck();
    setTask(null);
  };

  const confirmDisconnect = async (): Promise<void> => {
    if (busy) return;
    const confirmed = window.confirm(
      'Disconnect ShipStation?\n\nProducts and stock stop updating, and new orders are no longer sent for fulfilment, until you connect again.'
    );
    if (!confirmed) return;
    begin('disconnect');
    const { gone, notice } = await disconnect();
    if (gone) {
      go('home');
      onDisconnected();
    }
    setNotices([notice]);
    setTask(null);
  };

  const useNewKey = (): void => go('key', true);
  const rejected = isRejected(check ?? null);
  const syncButton = { onPrimary: sync, primaryLoading: task === 'sync' };
  const footer = ((): StepNavigationProps & { onPrimary: () => void | Promise<void> } => {
    switch (view) {
      case 'connect': {
        const cancel = beat === 'key' ? { onSkip: () => go('home'), skipLabel: 'Cancel' } : {};
        return method === 'key'
          ? {
              primaryLabel: failure ? 'Try again' : STEPS.shipstation.primaryLabel,
              onPrimary: connectWithKey,
              primaryDisabled: !typedKey,
              primaryLoading: task === 'connect',
              ...cancel,
            }
          : {
              primaryLabel: signedOut ? 'Reconnect ShipStation' : 'Connect with ShipStation',
              onPrimary: startSignIn,
              primaryLoading: signIn.busy,
              ...cancel,
            };
      }
      case 'off':
        return { primaryLabel: 'Turn it on', onPrimary: turnOn, primaryLoading: task === 'settings' };
      case 'sync':
        return { primaryLabel: 'Sync now', ...syncButton, onSkip: () => go('home'), skipLabel: 'Not now' };
      case 'synced':
        return synced
          ? { primaryLabel: 'Done', onPrimary: () => go('home') }
          : { primaryLabel: 'Sync again', ...syncButton, onSkip: () => go('home'), skipLabel: 'Done' };
      case 'home':
        return rejected
          ? { primaryLabel: 'Use a new key', onPrimary: useNewKey, onSkip: recheck, skipLabel: 'Test again' }
          : {
              primaryLabel: 'Test again',
              onPrimary: recheck,
              primaryLoading: check === undefined,
              onSkip: useNewKey,
              skipLabel: 'Use a new key',
            };
    }
  })();

  const shown: Notice[] = [
    ...(signedOut
      ? [
          {
            tone: 'danger',
            title: signInOffered ? 'ShipStation has signed you out' : 'Your ShipStation connection has ended',
            text: `Products and stock have stopped updating, and new orders aren’t being sent. ${
              signInOffered ? 'Reconnect' : 'Connect with an API key'
            } to start them again. Orders that didn’t go out are marked on your orders page, where you can send them.`,
          } as const,
        ]
      : []),
    ...(view === 'off'
      ? [
          {
            tone: 'warning',
            title: 'ShipStation is switched off',
            text: 'It’s still connected, but products and stock aren’t updating and new orders aren’t being sent.',
          } as const,
        ]
      : []),
    ...(view === 'home' && check !== undefined && !check?.success ? [checkFailedNotice(check)] : []),
    // A rejected key fails every part of a sync, so it goes on its own.
    ...(view === 'home' && rejected ? [] : notices),
  ];

  return (
    <Panel
      level={3}
      title={
        view === 'connect'
          ? beat === 'key'
            ? 'Use a new key'
            : STEPS.shipstation.title
          : view === 'sync'
            ? STEPS.import.title
            : 'ShipStation'
      }
      helper={view === 'connect' ? STEPS.shipstation.helper : undefined}
      onSubmit={footer.onPrimary}
      banner={
        <>
          {shown.map((notice) => (
            <Banner
              key={notice.title}
              tone={notice.tone}
              title={notice.title}
              items={notice.items}
              action={
                notice.retryTracking ? (
                  <Button size="sm" variant="secondary" onClick={() => void retryTracking()}>
                    Try again
                  </Button>
                ) : null
              }
            >
              {notice.text}
            </Banner>
          ))}
          {view === 'connect' && method === 'key' ? (
            <SecondStepNotice
              before={connected ? 'change your ShipStation connection' : 'connect ShipStation'}
              reason="Your orders go to whichever account you connect, so changing it needs a second step."
            />
          ) : null}
        </>
      }
      footer={
        <>
          <StepNavigation
            {...footer}
            onPrimary={() => void footer.onPrimary()}
            primaryDisabled={footer.primaryDisabled || busy}
            skipDisabled={busy}
          />
          {connected && (view === 'home' || view === 'off' || (signedOut && beat !== 'key')) ? (
            <ShipStationOptions
              busy={busy}
              onDisconnect={() => void confirmDisconnect()}
              onSync={view === 'home' ? () => void sync() : undefined}
              syncing={task === 'sync'}
            />
          ) : null}
        </>
      }
    >
      {view === 'connect' ? (
        <ShipStationConnect
          method={method}
          onSwitch={
            signInOffered
              ? (next) => {
                  begin(null);
                  setApiKey('');
                  setChoseKey(next === 'key');
                }
              : undefined
          }
          apiKey={apiKey}
          onApiKeyChange={(value) => {
            setApiKey(value);
            setFailure(null);
            setNotices([]);
          }}
          // Not on arrival, when it would pull a page with other cards on it down to this one.
          autoFocus={choseKey}
          disabled={busy}
          failure={failure}
        >
          {beat === 'key' && !signedOut ? (
            <p className={styles.note}>Your store keeps using {current} until the new one works.</p>
          ) : null}
        </ShipStationConnect>
      ) : null}

      <div role="status">
        {task === 'sync' ? (
          <p className={styles.waiting}>
            <Spinner size="sm" label={null} /> Syncing your catalog. A large one can take a few minutes.
          </p>
        ) : view === 'sync' ? (
          <p className={styles.waiting}>Sync now to bring in your products and stock.</p>
        ) : view === 'home' && check === undefined ? (
          <p className={styles.waiting}>
            <Spinner size="sm" label={null} /> Checking your connection…
          </p>
        ) : view === 'home' && check?.success ? (
          <>
            <ShipStationConnected maskedKey={integration.configuration?.apiKeyMasked}>
              Your connection is good
            </ShipStationConnected>
            {/* The one pass that comes with a refusal: a plan without warehouse access. */}
            {check.data?.details?.status === 401 ? <p className={styles.note}>{check.data.message}</p> : null}
          </>
        ) : null}
      </div>
    </Panel>
  );
}
