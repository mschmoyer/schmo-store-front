/** Everything before the tabs: signing in, choosing a store, and turning alerts on. */

import { IconBrandGoogleFilled, IconChevronRight } from '@tabler/icons-react';
import { type ReactElement, useState } from 'react';
import { count } from '../lib/format';
import { openPage, signIn } from '../lib/native';
import { SITE } from '../lib/api';
import type { Store } from '../lib/types';
import { Brand, Logo, Mark } from '../ui';

/** The first screen. `onToken` gets the session once the sign-in sheet has closed. */
export function SignIn({ onToken }: { onToken: (token: string) => Promise<void> }): ReactElement {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const token = await signIn();
      if (token) await onToken(token);
    } catch (caught) {
      setError(caught instanceof Error && caught.message ? caught.message : 'Sign-in didn’t finish. Try again.');
    }
    setBusy(false);
  };

  return (
    <main className="gate sign-in">
      <Brand />
      <div className="welcome">
        <h1>Your shop, in your pocket</h1>
        <p className="plain">Sign in with the Google account you use on rebelshops.com.</p>
        {error ? <p className="notice bad-note" role="alert">{error}</p> : null}
        <button type="button" className="btn" onClick={() => void start()} disabled={busy} aria-busy={busy}>
          {busy ? <span className="spinner" /> : <IconBrandGoogleFilled size={20} aria-hidden="true" />}
          Continue with Google
        </button>
        <button type="button" className="create-store small" onClick={() => openPage(`${SITE}/create-store`)}>
          No store yet? <strong>Create one</strong>
        </button>
      </div>
    </main>
  );
}

/** Shown once, to someone with several stores. */
export function PickStore({ stores, onPick }: { stores: Store[]; onPick: (id: string) => void }): ReactElement {
  return (
    <div className="gate">
      <Brand />
      <div className="stack" style={{ gap: 8 }}>
        <h1>Which store first?</h1>
        <p className="dim">You can switch any time from the top of the screen.</p>
      </div>
      <div style={{ borderTop: '1px solid var(--line)' }}>
        {stores.map((store) => (
          <button type="button" className="row" key={store.id} onClick={() => onPick(store.id)} style={{ gap: 14, padding: '18px 0' }}>
            <Logo name={store.name} src={store.logoUrl} size={52} />
            <span className="grow">
              <span className="strong truncate" style={{ fontSize: 18 }}>{store.name}</span>
              <span className="dim" style={{ fontSize: 15 }}>{store.toShip ? `${count(store.toShip, 'order')} to ship` : 'Nothing to ship'}</span>
            </span>
            <IconChevronRight size={18} className="dim" aria-hidden="true" />
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Asks before iOS does. iOS shows its own question only once, so it is worth saying first what the
 * alerts are for.
 */
export function AllowAlerts({ several, onAllow, onSkip }: { several: boolean; onAllow: () => Promise<void>; onSkip: () => void }): ReactElement {
  const [busy, setBusy] = useState(false);
  return (
    <div className="gate">
      <Brand />
      <div className="alert-card" aria-hidden="true">
        <span className="alert-icon"><Mark size={26} viewBox="-7 0 100 100" /></span>
        <span className="grow" style={{ gap: 1 }}>
          <span style={{ display: 'flex', justifyContent: 'space-between' }}>
            <strong className="strong">Your store</strong><span className="dim" style={{ fontSize: 13 }}>now</span>
          </span>
          <span className="strong">New order for $48.00</span>
          <span className="plain">What they bought</span>
        </span>
      </div>
      <div className="stack" style={{ gap: 12 }}>
        <h1>Hear about every sale</h1>
        <p className="plain" style={{ fontSize: 17 }}>
          Your phone buzzes when a customer pays{several ? ', for all of your stores. You can turn any store off later.' : '. You can turn it off later.'}
        </p>
      </div>
      <div>
        <button type="button" className="btn" disabled={busy} onClick={() => { setBusy(true); void onAllow(); }}>Turn on order alerts</button>
        <button type="button" className="btn light" onClick={onSkip}>Not now</button>
      </div>
    </div>
  );
}

/** Signed in, with nothing to show or no way to fetch it. */
export function Stopped({ title, body, action, onAction, onSignOut }: {
  title: string;
  body: string;
  action: string;
  onAction: () => void;
  onSignOut: () => void;
}): ReactElement {
  return (
    <div className="gate">
      <Brand />
      <div className="stack" style={{ gap: 8 }} role="status">
        <h1>{title}</h1>
        <p className="plain">{body}</p>
      </div>
      <div>
        <button type="button" className="btn" onClick={onAction}>{action}</button>
        <button type="button" className="btn light" onClick={onSignOut}>Sign out</button>
      </div>
    </div>
  );
}
