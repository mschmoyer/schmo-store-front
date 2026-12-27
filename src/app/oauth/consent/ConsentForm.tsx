'use client';

import * as React from 'react';
import { IconAlertTriangle, IconDeviceDesktop } from '@tabler/icons-react';
import shell from '@/app/login/Login.module.css';
import { fetchWithStepUp } from '@/components/auth';
import { Badge, Button, Checkbox } from '@/components/ui';
import type { ReturnAddress } from '@/lib/auth/oauth/apps';
import { MCP_SCOPES, type McpScope } from '@/lib/mcp/scopes';
import styles from './Consent.module.css';

/** What a permission means for the merchant, where the label alone could be misread. */
const HINTS: Partial<Record<McpScope, string>> = {
  'customers:read': 'These are other people’s details. Whoever makes the app gets them too.',
  'products:write': 'Drafts only. You publish them.',
  'orders:write': 'Only orders you were already paid for. Each one is held until you release it.',
};

interface ConsentFormProps {
  /** The signed request, sent back untouched. */
  query: string;
  app: { name: string; host: string; recognised: boolean; returnsTo: ReturnAddress };
  permissions: { scope: McpScope; ticked: boolean; justRefused: boolean }[];
  /** What the app may do now, did not ask for this time, and so will no longer be able to do. */
  losing: McpScope[];
  stores: { id: string; name: string }[];
  tickedStores: string[];
  /** Whether the app is connected already, so this answer replaces an earlier one. */
  connected: boolean;
}

/** Where the merchant is: still deciding, waiting for us, or on the way back to the app. */
type Progress = 'asking' | 'sending' | { returnUrl: string; connected: boolean };

/** Add or remove a value. */
const toggled = <T,>(values: readonly T[], value: T, on: boolean): T[] =>
  on ? [...values, value] : values.filter((each) => each !== value);

/**
 * The question itself: who is asking, for which stores, to do what.
 *
 * The answer is sent with `fetch`, not a form post. Our CSP stops a form from redirecting to another site,
 * which is where the merchant goes next.
 *
 * @param props - {@link ConsentFormProps}
 * @returns The form, then a note that they are on their way back.
 */
export function ConsentForm({
  query,
  app,
  permissions,
  losing,
  stores,
  tickedStores,
  connected,
}: ConsentFormProps): React.ReactElement {
  const [scopes, setScopes] = React.useState(() => permissions.filter((each) => each.ticked).map((each) => each.scope));
  const [storeIds, setStoreIds] = React.useState(tickedStores);
  const [progress, setProgress] = React.useState<Progress>('asking');
  const [error, setError] = React.useState<string | null>(null);

  const answer = async (accept: boolean): Promise<void> => {
    if (accept && storeIds.length === 0) return setError('Choose at least one store.');
    if (accept && scopes.length === 0) return setError('Choose at least one permission, or cancel.');
    setError(null);
    setProgress('sending');
    try {
      const response = await fetchWithStepUp('/api/oauth/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, accept, scopes, stores: storeIds }),
      });
      const body = (await response.json()) as { data?: { url: string }; error?: string };
      if (!response.ok || !body.data) {
        setError(body.error ?? 'That didn’t work. Try again.');
        return setProgress('asking');
      }
      setProgress({ returnUrl: body.data.url, connected: accept });
      window.location.assign(body.data.url);
    } catch {
      setError('We couldn’t reach RebelShops. Check your connection and try again.');
      setProgress('asking');
    }
  };

  if (typeof progress === 'object') {
    return (
      <div role="status">
        <h1 className={shell.title}>{progress.connected ? 'Connected' : 'Not connected'}</h1>
        <p className={shell.subtitle}>
          {progress.connected ? 'You can close this page. ' : 'Nothing was shared. '}
          Taking you back to {app.returnsTo.label}. <a href={progress.returnUrl}>Go there now</a>
        </p>
      </div>
    );
  }

  const busy = progress === 'sending';
  return (
    <form
      className={styles.form}
      aria-labelledby="consent-title"
      onSubmit={(event) => {
        event.preventDefault();
        void answer(true);
      }}
    >
      <div>
        <h1 className={shell.title} id="consent-title">
          Let “{app.name}” use your store?
        </h1>
        <p className={styles.lead}>
          {app.recognised ? (
            <>
              That is the name it gives itself. It comes from <strong className={styles.host}>{app.host}</strong>,
              which we recognise.
            </>
          ) : (
            'That is the name it gives itself, and any app can use any name.'
          )}
        </p>
      </div>

      {app.recognised ? null : (
        <div className={styles.warning}>
          <IconAlertTriangle size={18} aria-hidden="true" className={styles.icon} />
          <p>
            <strong>We don’t recognise this app.</strong> It comes from{' '}
            <strong className={styles.host}>{app.host}</strong>. Connect it only if you know and trust who runs that
            site.
          </p>
        </div>
      )}

      {app.returnsTo.local ? (
        <div className={styles.warning}>
          <IconDeviceDesktop size={18} aria-hidden="true" className={styles.icon} />
          <p>
            <strong>It runs on this computer</strong>, at{' '}
            <strong className={styles.host}>{app.returnsTo.label}</strong>. Any program here can use this name, so
            continue only if you just started it yourself.
          </p>
        </div>
      ) : (
        <p className={styles.note}>
          Your answer goes to <strong className={styles.host}>{app.returnsTo.label}</strong>.
        </p>
      )}

      {stores.length === 1 ? (
        <p className={styles.store}>
          <span className={styles.legend}>Store</span> {stores[0].name}
        </p>
      ) : (
        <fieldset className={styles.group} disabled={busy}>
          <legend className={styles.legend}>Which stores?</legend>
          {stores.map((store) => (
            <Checkbox
              key={store.id}
              label={store.name}
              checked={storeIds.includes(store.id)}
              onChange={(event) => setStoreIds(toggled(storeIds, store.id, event.target.checked))}
            />
          ))}
        </fieldset>
      )}

      <fieldset className={styles.group} disabled={busy}>
        <legend className={styles.legend}>What may it do?</legend>
        {permissions.map(({ scope, justRefused }) => (
          <Checkbox
            key={scope}
            label={
              justRefused ? (
                <>
                  {MCP_SCOPES[scope].label}{' '}
                  <Badge size="sm">
                    Just asked for
                  </Badge>
                </>
              ) : (
                MCP_SCOPES[scope].label
              )
            }
            hint={HINTS[scope]}
            checked={scopes.includes(scope)}
            onChange={(event) => setScopes(toggled(scopes, scope, event.target.checked))}
          />
        ))}
      </fieldset>

      {connected ? (
        <p className={styles.note}>
          This app is already connected. What you choose now replaces what it could do before.
          {losing.length > 0 ? (
            <> It didn’t ask for these again, so it will lose them: {losing.map((scope) => MCP_SCOPES[scope].label).join('; ')}.</>
          ) : null}
        </p>
      ) : null}
      <p className={styles.note}>It stays connected for 90 days. You can end it sooner under Security.</p>

      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}

      <div className={styles.actions}>
        <Button type="submit" size="lg" fullWidth loading={busy}>
          Connect
        </Button>
        <Button type="button" size="lg" variant="secondary" fullWidth disabled={busy} onClick={() => void answer(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
