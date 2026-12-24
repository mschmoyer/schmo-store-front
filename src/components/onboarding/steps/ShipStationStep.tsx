'use client';

import * as React from 'react';
import { Banner, StepNavigation, StepPanel } from '@/components/wizard';
import {
  KEY_FAILURE_TITLES,
  SIGN_IN_COPY,
  SIGN_IN_NOT_STARTED,
  neverReached,
  readSignInResult,
} from '@/components/shipstation/outcomes';
import { ShipStationConnect } from '@/components/shipstation/ShipStationConnect';
import { ShipStationConnected } from '@/components/shipstation/ShipStationConnected';
import { useShipStationSignIn } from '@/components/shipstation/useShipStationSignIn';
import { STEPS } from '../lib/steps';
import type { OnboardingApi } from '../useOnboarding';
import styles from '../Onboarding.module.css';

/** Small info mark for the "what we do with this" note. */
function InfoMark(): React.ReactElement {
  return (
    <svg className={styles.helpIcon} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="6.9" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 7.3v4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="4.9" r="0.85" fill="currentColor" />
    </svg>
  );
}

/**
 * Step 3 — Connect ShipStation.
 *
 * An API key is the way in. Where the server also offers signing in, that comes first and the key is a
 * click behind it. Either way the wizard moves on only after ShipStation has answered a real
 * request.
 *
 * "Test connection" performs a real `GET /v2/warehouses` against ShipStation
 * (server-side, `POST /api/onboarding/shipstation`). Nothing is saved unless
 * that call succeeds, and each failure mode gets its own title, sentence and
 * action. There is no simulated branch anywhere in this path — see
 * `src/app/api/onboarding/_lib/shipstation.ts`.
 *
 * "Skip for now" is honest: it records the skip, sends the merchant on, and
 * their store lands with the copy deck's "connect ShipStation and we'll pull
 * your catalog in" empty state rather than a broken shop.
 *
 * @param props.api - The onboarding API
 * @returns The ShipStation step
 */
export default function ShipStationStep({ api }: { api: OnboardingApi }): React.ReactElement {
  const { connected, signInOffered, maskedKey } = api.state.shipstation;
  const [apiKey, setApiKey] = React.useState('');
  const [replacing, setReplacing] = React.useState(false);
  const [choseKey, setChoseKey] = React.useState(false);
  const usingKey = choseKey || !signInOffered;
  const signIn = useShipStationSignIn('onboarding');
  const [signInError, setSignInError] = React.useState<string | null>(null);
  // Read while rendering, because the wizard rewrites the address straight afterwards.
  const [returned, setReturned] = React.useState(() => readSignInResult(window.location.search));
  const [failure, setFailure] = React.useState<{
    status: string;
    message: string;
    action: string;
    detail?: string;
  } | null>(null);
  const [success, setSuccess] = React.useState<string | null>(null);

  const showForm = !connected || replacing;
  const canTest = apiKey.trim().length > 0;
  const notConnected = returned && returned.outcome !== 'connected' ? SIGN_IN_COPY[returned.outcome] : null;

  const test = async () => {
    // Enter submits the form; the handler must re-check what the button's
    // disabled state already covers.
    if (!canTest || api.busy) return;
    setFailure(null);
    setSuccess(null);
    const result = await api.submit('/api/onboarding/shipstation', { apiKey: apiKey.trim() });
    if (result) {
      setFailure(
        result.check ?? {
          status: 'unexpected',
          message: result.message,
          action: 'Try again',
        }
      );
      return;
    }
    setApiKey('');
    setReplacing(false);
    setSuccess('Connected. We can see your ShipStation account.');
  };

  const connect = async () => {
    if (api.busy || signIn.busy) return;
    setReturned(null);
    setSignInError(null);
    setSignInError(await signIn.start());
  };

  const switchTo = (key: boolean) => {
    setChoseKey(key);
    setFailure(null);
    setSignInError(null);
    setReturned(null);
  };

  const advance = async () => {
    // Already connected and not editing: just move on.
    await api.submit('/api/onboarding/state', { step: 'import' });
  };

  const skip = async () => {
    setFailure(null);
    await api.submit('/api/onboarding/shipstation', { skip: true });
  };

  const back = async () => {
    await api.navigate('store');
  };

  const warehouses = api.state.shipstation.warehouseCount;
  const primary = !showForm
    ? { label: 'Continue', action: advance }
    : usingKey
      ? { label: failure ? failure.action : 'Test connection', action: test }
      : { label: 'Connect with ShipStation', action: connect };

  return (
    <StepPanel
      step={STEPS.shipstation}
      onSubmit={primary.action}
      banner={
        failure ? (
          <Banner
            tone={neverReached(failure.status) ? 'warning' : 'danger'}
            title={KEY_FAILURE_TITLES[failure.status] ?? 'That didn’t work'}
          >
            {failure.message}
          </Banner>
        ) : signInError ? (
          <Banner tone="danger" title={SIGN_IN_NOT_STARTED}>
            {signInError}
          </Banner>
        ) : notConnected ? (
          <Banner tone="warning" title={notConnected.title}>
            {notConnected.text}
          </Banner>
        ) : success ? (
          <Banner tone="success" title="ShipStation connected">
            {success}
            {typeof warehouses === 'number'
              ? ` We can see ${warehouses} warehouse${warehouses === 1 ? '' : 's'} on this account.`
              : ''}
          </Banner>
        ) : null
      }
      footer={
        <StepNavigation
          primaryLabel={primary.label}
          onPrimary={primary.action}
          primaryDisabled={showForm && usingKey ? !canTest : false}
          primaryLoading={api.busy || signIn.busy}
          onBack={back}
          onSkip={showForm ? skip : undefined}
          skipLabel="Skip for now"
        />
      }
    >
      {!showForm ? (
        <ShipStationConnected
          maskedKey={maskedKey}
          onReplace={() => {
            setReplacing(true);
            setChoseKey(true);
            setSuccess(null);
          }}
        />
      ) : (
        <ShipStationConnect
          method={usingKey ? 'key' : 'signIn'}
          onSwitch={signInOffered ? (method) => switchTo(method === 'key') : undefined}
          apiKey={apiKey}
          onApiKeyChange={(value) => {
            setApiKey(value);
            setFailure(null);
          }}
          autoFocus
          disabled={api.busy}
          failure={failure?.status}
        >
          {failure && neverReached(failure.status) ? (
            <p className={styles.inlineNote}>
              Nothing was saved and nothing was changed in ShipStation. You can retry, or skip this
              and connect later from Settings — your store will still be created.
            </p>
          ) : null}
          <div className={styles.helpNote}>
            <InfoMark />
            <span>
              {/* This connection is not read-only any more. Once the store is live, every paid
                  order is pushed to ShipStation as a shipment, so promising we never
                  write would be false the first time somebody buys something. */}
              <strong>Setup only reads.</strong> Products, SKUs, prices, images and stock levels
              come in, and nothing in ShipStation changes while you set up. Once your store is
              live, this same {usingKey ? 'key' : 'connection'} sends each paid order over for
              fulfilment.
            </span>
          </div>
        </ShipStationConnect>
      )}

      {api.state.shipstation.planLimited ? (
        <p className={styles.inlineNote}>
          ShipStation reports this account’s plan limits warehouse access. You’re connected — we may
          just see less than the full picture.
        </p>
      ) : null}

    </StepPanel>
  );
}
