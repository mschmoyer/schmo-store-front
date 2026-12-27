/**
 * Sends notifications to iPhones through Apple's push service (APNs).
 *
 * HTTP/2 straight to Apple, with a token signed by our key. A push vendor would be one more company
 * receiving order details, for what is one signed request.
 */

import { sign } from 'crypto';
import { connect, type ClientHttp2Session } from 'http2';

/** Apple's two services. A token issued for one is refused by the other. */
export type ApnsEnvironment = 'sandbox' | 'production';

const HOSTS: Record<ApnsEnvironment, string> = {
  production: 'https://api.push.apple.com',
  sandbox: 'https://api.sandbox.push.apple.com',
};

/** Apple refuses a signing token over an hour old, and refuses new ones made too often. */
const TOKEN_REUSE_MS = 45 * 60 * 1000;

const REQUEST_TIMEOUT_MS = 10_000;

/** Answers that mean the token will never work again. */
const GONE = new Set(['Unregistered', 'BadDeviceToken', 'DeviceTokenNotForTopic', 'ExpiredToken']);

/** What this deployment signs with. */
export interface ApnsConfig {
  keyId: string;
  teamId: string;
  privateKey: string;
  bundleId: string;
}

/** One phone. */
export interface PushTarget {
  id: string;
  token: string;
  environment: ApnsEnvironment;
}

/** What to show, and what to open. */
export interface PushMessage {
  title: string;
  subtitle?: string;
  body: string;
  /** Groups alerts on the lock screen. */
  threadId: string;
  /** A second alert with the same id replaces the first instead of adding to it. */
  collapseId: string;
  data: Record<string, string>;
}

/** What became of one alert. `gone` means delete the phone; `failed` is worth another try. */
export type PushOutcome = 'sent' | 'gone' | 'failed';

/**
 * Read the push key.
 *
 * @returns The settings, or `null` when push is not set up on this server.
 */
export function getApnsConfig(): ApnsConfig | null {
  const keyId = process.env.APNS_KEY_ID?.trim();
  const teamId = process.env.APNS_TEAM_ID?.trim();
  // Dashboards that hold one line per variable store the key's line breaks as `\n`.
  const privateKey = process.env.APNS_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
  const bundleId = process.env.APNS_BUNDLE_ID?.trim() || 'com.rebelshops.admin';
  return keyId && teamId && privateKey ? { keyId, teamId, privateKey, bundleId } : null;
}

let cached: { key: string; value: string; madeAt: number } | null = null;

/**
 * Sign, or reuse, the token that tells Apple who is sending.
 *
 * @param config - The push key.
 * @returns An ES256 JWT.
 */
function providerToken(config: ApnsConfig): string {
  const key = `${config.teamId}:${config.keyId}`;
  if (cached?.key === key && Date.now() - cached.madeAt < TOKEN_REUSE_MS) return cached.value;

  const encode = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = `${encode({ alg: 'ES256', kid: config.keyId })}.${encode({
    iss: config.teamId,
    iat: Math.floor(Date.now() / 1000),
  })}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key: config.privateKey, dsaEncoding: 'ieee-p1363' });
  cached = { key, value: `${unsigned}.${signature.toString('base64url')}`, madeAt: Date.now() };
  return cached.value;
}

/**
 * Send one alert over an open connection.
 *
 * @param session - Connection to the phone's service.
 * @param config - The push key.
 * @param target - The phone.
 * @param message - What to show.
 * @returns What became of it. Never rejects.
 */
function deliver(
  session: ClientHttp2Session,
  config: ApnsConfig,
  target: PushTarget,
  message: PushMessage
): Promise<PushOutcome> {
  return new Promise((resolve) => {
    const request = session.request({
      ':method': 'POST',
      ':path': `/3/device/${target.token}`,
      authorization: `bearer ${providerToken(config)}`,
      'apns-topic': config.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-expiration': String(Math.floor(Date.now() / 1000) + 24 * 60 * 60),
      'apns-collapse-id': message.collapseId,
    });
    let status = 0;
    let body = '';
    request.setEncoding('utf8');
    request.setTimeout(REQUEST_TIMEOUT_MS, () => request.close());
    request.on('response', (headers) => (status = Number(headers[':status'])));
    request.on('data', (chunk: string) => (body += chunk));
    // `close` follows every ending, an error included, so it is the one place that answers.
    request.on('error', () => undefined);
    request.on('close', () => {
      if (status === 200) return resolve('sent');
      let reason = '';
      try {
        reason = String((JSON.parse(body) as { reason?: string }).reason ?? '');
      } catch {
        // No JSON: the connection dropped.
      }
      if (status === 410 || GONE.has(reason)) return resolve('gone');
      // Never the device token.
      console.error(`[push] Apple did not accept an alert: HTTP ${status || 'none'} ${reason}`.trim());
      resolve('failed');
    });
    request.end(
      JSON.stringify({
        aps: {
          alert: { title: message.title, subtitle: message.subtitle, body: message.body },
          sound: 'default',
          'thread-id': message.threadId,
        },
        ...message.data,
      })
    );
  });
}

/**
 * Send an alert to several phones.
 *
 * @param config - The push key.
 * @param targets - The phones.
 * @param message - What to show.
 * @param hosts - Apple's addresses, replaceable in tests.
 * @returns Each phone's outcome, by id. Never rejects.
 */
export async function sendPush(
  config: ApnsConfig,
  targets: readonly PushTarget[],
  message: PushMessage,
  hosts: Record<ApnsEnvironment, string> = HOSTS
): Promise<Map<string, PushOutcome>> {
  const outcomes = new Map<string, PushOutcome>();
  for (const environment of ['production', 'sandbox'] as const) {
    const group = targets.filter((target) => target.environment === environment);
    if (group.length === 0) continue;

    let session: ClientHttp2Session | null = null;
    try {
      session = connect(hosts[environment]);
      // Without a listener a refused connection would crash the process; each request still reports it.
      session.on('error', () => undefined);
      const open = session;
      const results = await Promise.all(group.map((target) => deliver(open, config, target, message)));
      group.forEach((target, index) => outcomes.set(target.id, results[index]));
    } catch (error) {
      // A malformed key throws while signing.
      console.error('[push] could not send:', error instanceof Error ? error.name : 'unknown error');
      group.forEach((target) => outcomes.set(target.id, 'failed'));
    } finally {
      session?.close();
    }
  }
  return outcomes;
}
