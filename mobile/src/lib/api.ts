/**
 * Calls to the RebelShops server.
 *
 * On a phone they go through Capacitor's native HTTP rather than `fetch`: the app's pages have their
 * own origin, and opening the API to cross-origin browsers just for the app would be a wider door.
 */

import { Capacitor, CapacitorHttp } from '@capacitor/core';

/** Production, unless a development build says otherwise. */
export const SITE = (import.meta.env.VITE_API_ORIGIN as string | undefined) ?? 'https://rebelshops.com';

const native = Capacitor.isNativePlatform();

/** A refusal or a failure, worded for the person holding the phone. */
export class ApiError extends Error {
  /** HTTP status; 0 when the server was never reached. */
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

let token: string | null = null;
let storeId: string | null = null;
let onSignedOut: () => void = () => undefined;

/** Set who is calling. */
export function setToken(value: string | null): void {
  token = value;
}

/** Set which store every call is about. */
export function setStore(id: string | null): void {
  storeId = id;
}

/** Set what happens when the server no longer knows this session. */
export function whenSignedOut(callback: () => void): void {
  onSignedOut = callback;
}

/** Turn an address the server stores, which may be a bare path, into one the app can load. */
export function mediaUrl(path: string | null): string | null {
  if (!path) return null;
  if (/^(https?|data):/i.test(path)) return path;
  return native ? `${SITE}${path.startsWith('/') ? '' : '/'}${path}` : path;
}

/**
 * Call the API.
 *
 * @param method - HTTP method.
 * @param path - Path and query.
 * @param body - Sent as JSON.
 * @param store - Which store, when not the current one.
 * @returns The response's `data`.
 * @throws {ApiError} On any refusal or failure.
 */
export async function api<T>(method: string, path: string, body?: unknown, store: string | null = storeId): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (store) headers['X-Store-Id'] = store;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const sentAs = token;

  let status: number;
  let payload: { data?: T; error?: string } | null;
  try {
    if (native) {
      const response = await CapacitorHttp.request({
        method,
        url: SITE + path,
        headers,
        data: body,
        connectTimeout: 15_000,
        // A tracking refresh asks ShipStation while we wait.
        readTimeout: 120_000,
      });
      status = response.status;
      payload = typeof response.data === 'object' ? response.data : null;
    } else {
      const response = await fetch(path, {
        method,
        headers,
        credentials: 'omit',
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      status = response.status;
      payload = await response.json().catch(() => null);
    }
  } catch {
    throw new ApiError("Can't reach RebelShops. Check your connection.", 0);
  }

  // Only if this is still the same session: a slow answer must not sign out the next one.
  if (status === 401 && sentAs && sentAs === token) onSignedOut();
  if (status >= 400 || !payload) throw new ApiError(payload?.error ?? 'Something went wrong. Try again.', status);
  return payload.data as T;
}
