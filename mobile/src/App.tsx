/**
 * The app: who is signed in, which store they are looking at, and which screen is on top.
 *
 * There is no router. Four tabs stay mounted, so each keeps its place, and an order or a product
 * slides over whichever is showing.
 */

import { App as Phone } from '@capacitor/app';
import { SplashScreen } from '@capacitor/splash-screen';
import { IconCheck } from '@tabler/icons-react';
import { type ReactElement, useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, setStore, setToken, SITE, whenSignedOut } from './lib/api';
import { money } from './lib/format';
import {
  type AlertPermission, alertPermission, clearAlerts, isApp, listenForAlerts, openPage, savedToken, statusBar, turnOnAlerts,
} from './lib/native';
import type { AlertSettings, Home as HomeData, ShipStationState, Store } from './lib/types';
import { clearCache, useResource } from './lib/useResource';
import { Alerts } from './screens/Alerts';
import { AllowAlerts, PickStore, SignIn, Stopped } from './screens/Gate';
import { Home, Sales } from './screens/Home';
import { Order } from './screens/Order';
import { type OrderFilter, Orders } from './screens/Orders';
import { Product } from './screens/Product';
import { Products } from './screens/Products';
import { StoreTab } from './screens/Store';
import { Logo, Sheet, type Tab, TabBar, TopBar } from './ui';

/** What every tab is given. */
export interface TabProps {
  store: Store;
  /** Goes up whenever what is on screen may be out of date. */
  refresh: number;
  onSwitch: () => void;
  onView: () => void;
  /** Show a short message. */
  say: (message: string) => void;
}

type Page = { kind: 'order' | 'product'; id: string } | { kind: 'alerts' };

/** Neither is a secret, so ordinary storage will do. */
const LAST_STORE = 'rebelshops.store';
const ASKED = 'rebelshops.asked-alerts';

/** Everything behind the sign-in. Remounted for each store, so nothing of one shows under another. */
function Shop({ store, stores, startAt, refresh, permission, onAllow, onPick, onOpened, onSignOut, onChanged }: {
  store: Store;
  stores: Store[];
  /** An order an alert was tapped for. */
  startAt: string | null;
  refresh: number;
  permission: AlertPermission;
  onAllow: () => void;
  onPick: (id: string) => void;
  onOpened: () => void;
  onSignOut: () => void;
  onChanged: () => void;
}): ReactElement {
  const [tab, setTab] = useState<Tab>('home');
  const [page, setPage] = useState<Page | null>(null);
  const [switching, setSwitching] = useState(false);
  const [filter, setFilter] = useState<OrderFilter>('unshipped');
  const [message, setMessage] = useState<string | null>(null);

  const home = useResource<HomeData>(`home:${store.id}`, () => api('GET', '/api/mobile/home'), refresh);
  const alerts = useResource<AlertSettings>('alerts', () => api('GET', '/api/mobile/alerts'), refresh);
  const state = useResource<ShipStationState>(`store:${store.id}`, () => api('GET', '/api/mobile/store'), refresh);
  const now = home.data?.store ?? store;
  const synced = state.data?.shipstation.connected === true;

  useEffect(() => {
    if (!startAt) return;
    setSwitching(false);
    setPage({ kind: 'order', id: startAt });
    onOpened();
  }, [startAt, onOpened]);

  useEffect(() => statusBar(page && !switching ? 'light' : 'dark'), [page, switching]);

  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(() => setMessage(null), 3000);
    return () => clearTimeout(timer);
  }, [message]);

  // The swipe from the left edge that every iPhone app answers to.
  const edge = useRef<number | null>(null);
  const back = (): void => setPage(null);

  const shared: TabProps = { store: now, refresh, onSwitch: () => setSwitching(true), onView: () => openPage(now.url), say: setMessage };
  const openOrder = (id: string): void => setPage({ kind: 'order', id });
  const openProduct = (id: string): void => setPage({ kind: 'product', id });

  return (
    <div className="app"
      onTouchStart={(event) => { edge.current = page && event.touches[0].clientX < 24 ? event.touches[0].clientX : null; }}
      onTouchEnd={(event) => {
        if (edge.current !== null && event.changedTouches[0].clientX - edge.current > 80) back();
        edge.current = null;
      }}>
      <div inert={page !== null || switching}>
        <div className="screen tabbed" hidden={tab !== 'home'}>
          <Home home={home} onOrder={openOrder} onProduct={openProduct} onProducts={() => setTab('products')}
            onOrders={(next) => { setFilter(next); setTab('orders'); }}
            header={<TopBar name={now.name} logoUrl={now.logoUrl} onSwitch={shared.onSwitch} onView={shared.onView}><Sales home={home.data} /></TopBar>} />
        </div>
        <div className="screen tabbed" hidden={tab !== 'orders'}><Orders {...shared} filter={filter} onFilter={setFilter} onOpen={openOrder} /></div>
        <div className="screen tabbed" hidden={tab !== 'products'}><Products {...shared} onOpen={openProduct} /></div>
        <div className="screen tabbed" hidden={tab !== 'store'}>
          <StoreTab {...shared} alerts={alerts} permission={permission} state={state} onAlerts={() => setPage({ kind: 'alerts' })} onSignOut={onSignOut} onChanged={onChanged} />
        </div>
        <TabBar tab={tab} toShip={now.toShip} onPick={setTab} />
      </div>

      {page?.kind === 'order' ? <Order key={page.id} id={page.id} store={now} refresh={refresh} synced={synced} onBack={back} onChanged={onChanged} /> : null}
      {page?.kind === 'product' ? (
        <Product key={page.id} id={page.id} store={now} refresh={refresh} synced={synced} onBack={back} onChanged={onChanged} say={setMessage} />
      ) : null}
      {page?.kind === 'alerts' ? <Alerts alerts={alerts} permission={permission} onAllow={onAllow} onBack={back} /> : null}

      {switching ? (
        <Sheet title="Your stores" onClose={() => setSwitching(false)}>
          {stores.map((other) => (
            <button type="button" className="pick" key={other.id} aria-current={other.id === store.id ? 'true' : undefined}
              onClick={() => { setSwitching(false); onPick(other.id); }}>
              <Logo name={other.name} src={other.logoUrl} size={48} />
              <span className="grow">
                <span className="strong truncate" style={{ fontSize: 17 }}>{other.name}</span>
                <span className="dim num" style={{ fontSize: 15 }}>{money(other.salesTodayCents, other.currency)} today</span>
              </span>
              <span className={other.toShip ? 'strong' : 'dim'} style={{ fontSize: 15 }}>{other.toShip ? `${other.toShip} to ship` : 'All shipped'}</span>
              <span style={{ width: 22 }}>{other.id === store.id ? <IconCheck size={22} stroke={2.4} aria-hidden="true" /> : null}</span>
            </button>
          ))}
        </Sheet>
      ) : null}
      {message ? <div className="toast" role="status">{message}</div> : null}
    </div>
  );
}

/** The whole app. */
export function App(): ReactElement {
  const [phase, setPhase] = useState<'starting' | 'signed-out' | 'signed-in'>('starting');
  const [stores, setStores] = useState<Store[] | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [storeId, setStoreId] = useState<string | null>(null);
  const [permission, setPermission] = useState<AlertPermission>('unavailable');
  const [asked, setAsked] = useState(() => localStorage.getItem(ASKED) === 'yes');
  const [refresh, setRefresh] = useState(0);
  const [wanted, setWanted] = useState<{ storeId: string; orderId: string } | null>(null);
  const changed = useCallback(() => setRefresh((n) => n + 1), []);

  const forget = useCallback(() => {
    setToken(null);
    setStore(null);
    clearCache();
    void savedToken.clear();
    setStores(null);
    setStoreId(null);
    setFailure(null);
    setPhase('signed-out');
  }, []);

  const loadStores = useCallback(async () => {
    try {
      const { stores: found } = await api<{ stores: Store[] }>('GET', '/api/mobile/stores', undefined, null);
      setStores(found);
      setFailure(null);
      setStoreId((current) => {
        const next = current ?? (found.length === 1 ? found[0].id : localStorage.getItem(LAST_STORE));
        return found.some((store) => store.id === next) ? next : null;
      });
    } catch (error) {
      // 401 has already signed out.
      if (!(error instanceof ApiError && error.status === 401)) setFailure(error instanceof Error ? error.message : 'Something went wrong.');
    }
  }, []);

  // Once: read the saved session, and listen for alerts and for coming back to the app.
  useEffect(() => {
    whenSignedOut(forget);
    void listenForAlerts({ opened: (store, order) => setWanted({ storeId: store, orderId: order }), arrived: changed });
    const resumed = isApp
      ? Phone.addListener('appStateChange', ({ isActive }) => {
          if (!isActive) return;
          clearAlerts();
          changed();
          void alertPermission().then(setPermission);
        })
      : null;
    void savedToken
      .get()
      .catch(() => null)
      .then((token) => {
        setToken(token);
        setPhase(token ? 'signed-in' : 'signed-out');
      });
    return () => void resumed?.then((listener) => listener.remove());
  }, [changed, forget]);

  // The numbers beside each store go stale with everything else.
  useEffect(() => {
    if (phase === 'signed-in') void loadStores();
  }, [phase, refresh, loadStores]);

  // Registers on every launch: Apple can change a phone's token at any time.
  useEffect(() => {
    if (phase !== 'signed-in') return;
    void alertPermission().then((now) => {
      setPermission(now);
      if (now === 'on') void turnOnAlerts();
    });
  }, [phase]);

  const ready = phase === 'signed-out' || (phase === 'signed-in' && (stores !== null || failure !== null));
  useEffect(() => {
    if (ready && isApp) void SplashScreen.hide();
  }, [ready]);

  const pick = useCallback((id: string) => {
    localStorage.setItem(LAST_STORE, id);
    setStoreId(id);
  }, []);

  // An alert may be for another of their stores. Go there first.
  const wantedStore = wanted?.storeId;
  useEffect(() => {
    if (wantedStore && stores?.some((store) => store.id === wantedStore)) pick(wantedStore);
  }, [wantedStore, stores, pick]);

  const allow = async (): Promise<void> => {
    setPermission(await turnOnAlerts().catch(() => 'off' as const));
    localStorage.setItem(ASKED, 'yes');
    setAsked(true);
  };

  const signOut = async (): Promise<void> => {
    // The session's row, and this phone with it, goes on the server. If that fails we still forget it here.
    await api('POST', '/api/auth/logout', undefined, null).catch(() => undefined);
    forget();
  };

  const store = stores?.find((candidate) => candidate.id === storeId);
  // Before the children render, so their first request already names the right store.
  setStore(store?.id ?? null);

  const showsShop = store !== undefined && (permission !== 'ask' || asked);
  const onDark = !ready || phase === 'signed-out' || (store !== undefined && !showsShop);
  useEffect(() => {
    if (!showsShop) statusBar(onDark ? 'dark' : 'light');
  }, [showsShop, onDark]);

  if (!ready) return <div className="app" style={{ background: 'var(--ink)' }} role="status" aria-label="Starting" />;
  if (phase === 'signed-out') {
    return (
      <div className="app">
        <SignIn onToken={async (token) => { setToken(token); await savedToken.set(token); setPhase('signed-in'); }} />
      </div>
    );
  }
  if (!stores) {
    return <div className="app"><Stopped title="No connection" body={failure ?? ''} action="Try again" onAction={() => void loadStores()} onSignOut={() => void signOut()} /></div>;
  }
  if (stores.length === 0) {
    return (
      <div className="app">
        <Stopped title="No store yet" body="This Google account doesn’t have a store. Create one on the web, or sign in with a different account."
          action="Create a store" onAction={() => openPage(`${SITE}/create-store`)} onSignOut={() => void signOut()} />
      </div>
    );
  }
  if (!store) return <div className="app"><PickStore stores={stores} onPick={pick} /></div>;
  if (!showsShop) {
    return <div className="app"><AllowAlerts several={stores.length > 1} onAllow={allow} onSkip={() => { localStorage.setItem(ASKED, 'yes'); setAsked(true); }} /></div>;
  }
  return (
    <Shop key={store.id} store={store} stores={stores} refresh={refresh} permission={permission}
      startAt={wanted?.storeId === store.id ? wanted.orderId : null} onOpened={() => setWanted(null)}
      onAllow={() => void allow()} onPick={pick} onSignOut={() => void signOut()} onChanged={changed} />
  );
}
