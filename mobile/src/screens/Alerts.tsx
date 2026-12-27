import { type ReactElement, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { buzz, type AlertPermission } from '../lib/native';
import type { AlertSettings } from '../lib/types';
import type { Resource } from '../lib/useResource';
import { BackBar, Loaded, Logo, Scroll, Toggle } from '../ui';

/** Which orders buzz, and how much a locked phone gives away. */
export function Alerts({ alerts, permission, onAllow, onBack }: {
  alerts: Resource<AlertSettings>;
  permission: AlertPermission;
  onAllow: () => void;
  onBack: () => void;
}): ReactElement {
  const [error, setError] = useState<string | null>(null);

  const save = async (shown: AlertSettings, change: unknown): Promise<void> => {
    const before = alerts.data;
    alerts.set(shown);
    setError(null);
    try {
      await api('PUT', '/api/mobile/alerts', change);
    } catch (caught) {
      if (before) alerts.set(before);
      buzz.failure();
      setError(caught instanceof ApiError ? caught.message : 'That didn’t save. Try again.');
    }
  };

  return (
    <div className="screen pushed">
      <BackBar title="Alerts" onBack={onBack} />
      <Scroll onRefresh={alerts.reload} className="pad">
        <Loaded from={alerts}>
          {(settings) => (
            <div className="stack" style={{ gap: 26, padding: '0 4px' }}>
              {permission === 'ask' ? (
                <div className="notice"><div className="grow" style={{ gap: 10 }}>Alerts are off on this phone.<button type="button" className="btn short" onClick={onAllow}>Turn on alerts</button></div></div>
              ) : permission === 'off' ? (
                <p className="notice">Alerts are off on this phone. Turn them on in Settings, Apps, RebelShops, Notifications.</p>
              ) : !settings.available ? (
                <p className="notice">Alerts aren’t set up on the RebelShops server yet, so none will arrive.</p>
              ) : null}
              {error ? <p className="notice bad-note" role="alert">{error}</p> : null}
              <section>
                <div className="section-head"><h2>New orders</h2></div>
                {settings.stores.map((store) => (
                  <Toggle key={store.id} label={store.name} on={store.on} before={<Logo name={store.name} src={store.logoUrl} size={38} />}
                    onChange={(on) => void save({ ...settings, stores: settings.stores.map((other) => (other.id === store.id ? { ...other, on } : other)) }, { store: { id: store.id, on } })} />
                ))}
              </section>
              <section>
                <div className="section-head"><h2>Problems</h2></div>
                <Toggle label="Order didn’t reach ShipStation" hint="So a paid order never waits unseen" on={settings.orderProblems}
                  onChange={(orderProblems) => void save({ ...settings, orderProblems }, { orderProblems })} />
              </section>
              <section>
                <div className="section-head"><h2>On the lock screen</h2></div>
                <Toggle label="Show amount and items" hint="Off shows only “New order”" on={settings.showDetails}
                  onChange={(showDetails) => void save({ ...settings, showDetails }, { showDetails })} />
                <p className="small dim" style={{ marginTop: 12 }}>Customer names and addresses never appear in alerts.</p>
              </section>
            </div>
          )}
        </Loaded>
      </Scroll>
    </div>
  );
}
