import { IconBell, IconChevronRight, IconEye, IconLogout, IconPlug, IconShare, IconWorld } from '@tabler/icons-react';
import { type ComponentType, type ReactElement, useState } from 'react';
import { api, ApiError, mediaUrl, SITE } from '../lib/api';
import { when } from '../lib/format';
import { buzz, openPage, share, type AlertPermission } from '../lib/native';
import type { AlertSettings, ShipStationState } from '../lib/types';
import type { Resource } from '../lib/useResource';
import { Mark, Scroll, Sheet, Toggle, TopBar } from '../ui';
import type { TabProps } from '../App';

function Link({ icon: Icon, label, hint, warn, onClick }: {
  icon: ComponentType<{ size?: number }>;
  label: string;
  hint?: string;
  warn?: boolean;
  onClick: () => void;
}): ReactElement {
  return (
    <button type="button" className="row" onClick={onClick} style={{ gap: 14 }}>
      <Icon size={23} />
      <span className="grow"><span className="strong">{label}</span>{hint ? <span className={`small ${warn ? 'warn' : 'dim'}`}>{hint}</span> : null}</span>
      <IconChevronRight size={18} color="#8a8e96" aria-hidden="true" />
    </button>
  );
}

/** What the Alerts row says without opening it. */
function alertsHint(permission: AlertPermission, settings: AlertSettings | undefined): string {
  if (permission === 'unavailable') return 'Only in the iPhone app';
  if (permission !== 'on') return 'Off on this phone';
  if (!settings) return '';
  if (!settings.available) return 'Not set up on the server yet';
  const on = settings.stores.filter((store) => store.on).length;
  return on === 0 ? 'Off' : settings.stores.length === 1 ? 'On' : `On for ${on} of ${settings.stores.length} stores`;
}

/** The storefront itself, and the way out. */
export function StoreTab({ store, onSwitch, onView, alerts, permission, state, onAlerts, onSignOut, onChanged, say }: TabProps & {
  alerts: Resource<AlertSettings>;
  permission: AlertPermission;
  state: Resource<ShipStationState>;
  onAlerts: () => void;
  onSignOut: () => void;
  onChanged: () => void;
}): ReactElement {
  const [open, setOpen] = useState<boolean | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [noPicture, setNoPicture] = useState(false);
  const isOpen = open ?? store.isOpen;
  const ship = state.data?.shipstation;

  const setIsOpen = async (next: boolean): Promise<void> => {
    setOpen(next);
    try {
      await api('PUT', '/api/admin/store/visibility', { isPublic: next });
      say(next ? 'Your store is open' : 'Your store is closed to shoppers');
      onChanged();
    } catch (error) {
      setOpen(!next);
      buzz.failure();
      say(error instanceof ApiError ? error.message : 'That didn’t save. Try again.');
    }
  };

  const path = new URL(store.url).pathname;
  return (
    <>
      <TopBar name={store.name} logoUrl={store.logoUrl} onSwitch={onSwitch} onView={onView} />
      <Scroll onRefresh={async () => { await Promise.all([state.reload(), alerts.reload()]); onChanged(); }} className="pad">
        <button type="button" className="preview" onClick={onView} aria-label="Open your storefront">
          {!isOpen || noPicture ? <Mark size={72} /> : <img src={mediaUrl(`${path}/social-image`) ?? ''} alt="" onError={() => setNoPicture(true)} />}
        </button>
        <div className="pair" style={{ padding: '12px 0 4px' }}>
          <button type="button" className="btn short" onClick={onView}><IconEye size={20} aria-hidden="true" />View store</button>
          <button type="button" className="btn outline short" onClick={() => share(store.name, store.url)}><IconShare size={20} aria-hidden="true" />Share link</button>
        </div>
        <Toggle label={isOpen ? 'Store is open' : 'Store is closed'} hint={isOpen ? 'Shoppers can visit and buy' : 'Only you can see it'} on={isOpen} onChange={(on) => void setIsOpen(on)} />
        <Link icon={IconBell} label="Alerts" hint={alertsHint(permission, alerts.data)} onClick={onAlerts} />
        <Link icon={IconPlug} label="ShipStation" warn={ship?.needsAttention}
          hint={!ship ? '' : !ship.connected ? 'Not connected' : ship.needsAttention ? 'Needs attention' : ship.lastSyncAt ? `Connected. Synced ${when(ship.lastSyncAt)}` : 'Connected'}
          onClick={() => openPage(`${SITE}/admin/integrations`)} />
        <Link icon={IconWorld} label="Everything else" hint="Design, coupons, billing on the web" onClick={() => openPage(`${SITE}/admin`)} />
        <Link icon={IconLogout} label="Sign out" onClick={() => setLeaving(true)} />
      </Scroll>
      {leaving ? (
        <Sheet title="Sign out?" onClose={() => setLeaving(false)}>
          <p className="plain" style={{ margin: '6px 0 18px' }}>This phone stops getting order alerts until you sign in again.</p>
          <button type="button" className="btn" onClick={onSignOut}>Sign out</button>
          <button type="button" className="btn light" onClick={() => setLeaving(false)}>Stay signed in</button>
        </Sheet>
      ) : null}
    </>
  );
}
