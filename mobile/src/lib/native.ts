/** Everything that needs the phone itself. In a browser, for development, each does the nearest thing or nothing. */

import { Browser } from '@capacitor/browser';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { Clipboard } from '@capacitor/clipboard';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { PushNotifications } from '@capacitor/push-notifications';
import { Share } from '@capacitor/share';
import { StatusBar, Style } from '@capacitor/status-bar';
import { api, SITE } from './api';

/** `ios/App/App/AuthPlugin.swift`. */
interface AuthPlugin {
  /** Opens the system sign-in sheet and resolves with the code it came back with. Rejects when closed. */
  signIn(options: { url: string }): Promise<{ code: string }>;
  getToken(): Promise<{ token: string | null }>;
  setToken(options: { token: string }): Promise<void>;
  removeToken(): Promise<void>;
  /** Which of Apple's push services this build is signed for. */
  pushEnvironment(): Promise<{ environment: 'sandbox' | 'production' }>;
}

const Auth = registerPlugin<AuthPlugin>('Auth');

/** Whether this is the app rather than a browser. */
export const isApp = Capacitor.isNativePlatform();

const DEV_TOKEN_KEY = 'rebelshops.dev-token';

/** The saved session, from the Keychain. Browser storage is used by the development preview only. */
export const savedToken = {
  async get(): Promise<string | null> {
    return isApp ? (await Auth.getToken()).token : localStorage.getItem(DEV_TOKEN_KEY);
  },
  async set(token: string): Promise<void> {
    if (isApp) await Auth.setToken({ token });
    else localStorage.setItem(DEV_TOKEN_KEY, token);
  },
  async clear(): Promise<void> {
    if (isApp) await Auth.removeToken();
    else localStorage.removeItem(DEV_TOKEN_KEY);
  },
};

const base64url = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Sign in through the website's own login page.
 *
 * @returns The session token, or `null` when the person closed the sheet.
 */
export async function signIn(): Promise<string | null> {
  if (!isApp) throw new Error('Sign-in opens in the iPhone app. For the preview, see docs/mobile-app.md.');

  // PKCE: only this app instance can use the code, whoever else sees it.
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64url(new Uint8Array(digest));

  let code: string;
  try {
    ({ code } = await Auth.signIn({ url: `${SITE}/api/auth/mobile/authorize?challenge=${challenge}` }));
  } catch (error) {
    if ((error as { code?: string }).code === 'CANCELLED') return null;
    throw error;
  }
  return (await api<{ token: string }>('POST', '/api/auth/mobile/token', { code, verifier }, null)).token;
}

/** Where alerts stand: `ask` means iOS has not shown its question yet, and will only ever show it once. */
export type AlertPermission = 'on' | 'off' | 'ask' | 'unavailable';

/** Read whether iOS lets us show alerts. */
export async function alertPermission(): Promise<AlertPermission> {
  if (!isApp) return 'unavailable';
  const { receive } = await PushNotifications.checkPermissions();
  return receive === 'granted' ? 'on' : receive === 'denied' ? 'off' : 'ask';
}

/** Ask iOS for permission if it has not been asked, then register this phone. */
export async function turnOnAlerts(): Promise<AlertPermission> {
  if (!isApp) return 'unavailable';
  const { receive } = await PushNotifications.requestPermissions();
  if (receive !== 'granted') return 'off';
  await PushNotifications.register();
  return 'on';
}

/**
 * Wire up alerts. Call once, before anything registers.
 *
 * @param handlers - What to do when an alert is tapped, or arrives while the app is open.
 */
export async function listenForAlerts(handlers: {
  opened: (storeId: string, orderId: string) => void;
  arrived: () => void;
}): Promise<void> {
  if (!isApp) return;
  await PushNotifications.addListener('registration', ({ value }) => {
    // Tried again at the next launch, which registers every time.
    void Auth.pushEnvironment()
      .then(({ environment }) => api('POST', '/api/mobile/device', { token: value, environment }, null))
      .catch(() => undefined);
  });
  await PushNotifications.addListener('pushNotificationReceived', handlers.arrived);
  await PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
    const { storeId, orderId } = (notification.data ?? {}) as { storeId?: string; orderId?: string };
    if (storeId && orderId) handlers.opened(storeId, orderId);
  });
}

/** Clear delivered alerts from Notification Centre: whoever opened the app has seen them. */
export function clearAlerts(): void {
  if (isApp) void PushNotifications.removeAllDeliveredNotifications().catch(() => undefined);
}

/** Open a web page over the app, in Safari's own viewer. */
export function openPage(url: string): void {
  if (isApp) void Browser.open({ url, presentationStyle: 'popover', toolbarColor: '#ffffff' });
  else window.open(url, '_blank', 'noopener');
}

/** Show the system share sheet. */
export function share(title: string, url: string): void {
  // Rejects when the person closes the sheet, which is not a failure.
  void Share.share({ title, url }).catch(() => undefined);
}

/** Put text on the clipboard. */
export async function copy(text: string): Promise<void> {
  await Clipboard.write({ string: text });
}

/** Match the clock and battery to the header behind them. */
export function statusBar(over: 'dark' | 'light'): void {
  if (isApp) void StatusBar.setStyle({ style: over === 'dark' ? Style.Dark : Style.Light });
}

/** Small physical confirmations. */
export const buzz = {
  tap: (): void => void (isApp && Haptics.impact({ style: ImpactStyle.Light })),
  success: (): void => void (isApp && Haptics.notification({ type: NotificationType.Success })),
  failure: (): void => void (isApp && Haptics.notification({ type: NotificationType.Error })),
};
