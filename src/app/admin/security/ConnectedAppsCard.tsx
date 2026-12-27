'use client';

import * as React from 'react';
import Link from 'next/link';
import authStyles from '@/components/auth/Auth.module.css';
import { Badge, Button, Card, CardBody, CardHeader } from '@/components/ui';
import type { ConnectedApp, ConnectedAppCall } from '@/lib/mcp/connected-app';
import { MCP_SCOPES } from '@/lib/mcp/scopes';
import styles from './ConnectedAppsCard.module.css';
import type { ConnectedAppsState } from './useConnectedApps';

const OUTCOMES: Record<ConnectedAppCall['outcome'], string | null> = { ok: null, refused: 'Refused', error: 'Failed' };

const onDay = (iso: string): string => new Date(iso).toLocaleDateString(undefined, { dateStyle: 'medium' });
const atTime = (iso: string): string => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

interface AppRowProps {
  app: ConnectedApp;
  busy: boolean;
  onDisconnect: () => void;
}

/**
 * One connected app.
 *
 * @param props - {@link AppRowProps}
 * @returns A list item.
 */
function AppRow({ app, busy, onDisconnect }: AppRowProps): React.ReactElement {
  const facts: [string, string][] = [
    [app.stores.length === 1 ? 'Store' : 'Stores', app.stores.map((store) => store.name).join(', ') || 'None you still own'],
    ['Can', app.scopes.map((scope) => MCP_SCOPES[scope].label).join('; ')],
    ['Connected', onDay(app.connectedAt)],
    ['Last used', app.lastUsedAt ? atTime(app.lastUsedAt) : 'Not yet'],
    ['Ends on', onDay(app.expiresAt)],
  ];
  return (
    <li className={styles.app}>
      <div className={styles.head}>
        <div>
          <h3 className={styles.name}>“{app.name}”</h3>
          <p className={authStyles.note}>
            From <span className={styles.host}>{app.host}</span>{' '}
            {app.recognised ? null : (
              <Badge tone="amber" size="sm">
                Not recognised
              </Badge>
            )}
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          loading={busy}
          onClick={onDisconnect}
          aria-label={`Disconnect ${app.name} from ${app.host}`}
        >
          Disconnect
        </Button>
      </div>

      <dl className={styles.facts}>
        {facts.map(([term, fact]) => (
          <div key={term} className={styles.fact}>
            <dt>{term}</dt>
            <dd>{fact}</dd>
          </div>
        ))}
      </dl>

      {app.recentCalls.length > 0 ? (
        <details className={styles.calls}>
          <summary>Recent activity</summary>
          <ul className={authStyles.rows}>
            {app.recentCalls.map((call, index) => (
              <li key={`${call.at}-${index}`} className={styles.call}>
                <span>
                  {call.href ? <Link href={call.href}>{call.tool}</Link> : call.tool}
                  {OUTCOMES[call.outcome] ? <span className={styles.outcome}> · {OUTCOMES[call.outcome]}</span> : null}
                </span>
                <time dateTime={call.at} className={authStyles.note}>
                  {atTime(call.at)}
                </time>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </li>
  );
}

export interface ConnectedAppsCardProps {
  connected: ConnectedAppsState;
  /** Called after an app was disconnected, so the lists can be read again. */
  onDisconnected: () => void;
}

/**
 * The assistants a merchant has let in, what each may do and did, and the way to end it.
 *
 * @param props - {@link ConnectedAppsCardProps}
 * @returns The card, or nothing for someone who cannot connect an app.
 */
export function ConnectedAppsCard({ connected, onDisconnected }: ConnectedAppsCardProps): React.ReactElement | null {
  const [ending, setEnding] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const disconnect = async (app: ConnectedApp): Promise<void> => {
    setEnding(app.id);
    const response = await fetch(`/api/admin/connected-apps/${app.id}`, { method: 'DELETE' }).catch(() => null);
    setEnding(null);
    // Gone already is what they wanted.
    const done = response?.ok || response?.status === 404;
    setError(done ? null : `“${app.name}” is still connected. Try again.`);
    if (done) onDisconnected();
  };

  if (!connected.available) return null;
  return (
    <Card>
      <CardHeader
        title="Connected apps"
        titleAs="h2"
        subtitle={
          <>
            Assistants you let into your store. Disconnecting stops them at their next request.{' '}
            <Link href="/docs/security" className={styles.link}>
              What they can and can’t do
            </Link>
          </>
        }
      />
      <CardBody>
        {connected.apps.length > 0 ? (
          <>
            <ul className={authStyles.rows} aria-label="Connected apps">
              {connected.apps.map((app) => (
                <AppRow key={app.id} app={app} busy={ending === app.id} onDisconnect={() => void disconnect(app)} />
              ))}
            </ul>
            <p className={authStyles.note}>
              Every copy of Claude Code is one app here. Disconnecting it, or it losing its sign-in, affects all your
              computers.
            </p>
          </>
        ) : (
          <p className={authStyles.note}>
            None yet.{' '}
            <Link href="/admin/integrations#assistants" className={styles.link}>
              Connect Claude or ChatGPT
            </Link>
          </p>
        )}
        {error || connected.failed ? (
          <p className={authStyles.error} role="alert">
            {error ?? 'This list may be out of date. Refresh to try again.'}
          </p>
        ) : null}
      </CardBody>
    </Card>
  );
}
