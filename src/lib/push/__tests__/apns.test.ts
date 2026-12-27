/**
 * @jest-environment node
 */

/** The Apple push client, against a real HTTP/2 server standing in for Apple. */

import { generateKeyPairSync, verify } from 'node:crypto';
import { createServer, type Http2Server, type IncomingHttpHeaders } from 'node:http2';
import type { AddressInfo } from 'node:net';
import { getApnsConfig, sendPush, type PushMessage } from '../apns';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const config = {
  keyId: 'KEY',
  teamId: 'TEAM',
  privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  bundleId: 'com.example.app',
};
const message: PushMessage = {
  title: 'Shop', subtitle: 'New order for $5.00', body: 'Tee', threadId: 's', collapseId: 'new_order:1', data: { orderId: '1' },
};
const received: { headers: IncomingHttpHeaders; body: string }[] = [];
let server: Http2Server;
let host: string;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      received.push({ headers: request.headers, body });
      const token = request.url.split('/').pop();
      if (token === 'aa') return void response.writeHead(200).end();
      if (token === 'bb') return void response.writeHead(410).end(JSON.stringify({ reason: 'Unregistered' }));
      response.writeHead(503).end(JSON.stringify({ reason: 'ServiceUnavailable' }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterAll(() => new Promise((resolve) => server.close(resolve)));

const target = (id: string, token: string) => ({ id, token, environment: 'production' as const });

it('reports each phone separately and signs with our key', async () => {
  const outcomes = await sendPush(config, [target('1', 'aa'), target('2', 'bb'), target('3', 'cc')], message, {
    production: host,
    sandbox: 'http://127.0.0.1:1',
  });
  expect(Object.fromEntries(outcomes)).toEqual({ 1: 'sent', 2: 'gone', 3: 'failed' });

  const { headers, body } = received[0];
  expect(headers).toMatchObject({ 'apns-topic': 'com.example.app', 'apns-push-type': 'alert', 'apns-collapse-id': 'new_order:1' });
  expect(JSON.parse(body)).toMatchObject({ aps: { alert: { title: 'Shop' }, sound: 'default' }, orderId: '1' });
  const [head, claims, signature] = String(headers.authorization).replace('bearer ', '').split('.');
  expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({ iss: 'TEAM' });
  expect(
    verify('sha256', Buffer.from(`${head}.${claims}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'))
  ).toBe(true);
});

it('reports a failure rather than throwing when Apple is unreachable or the key is malformed', async () => {
  const nowhere = { production: 'http://127.0.0.1:1', sandbox: 'http://127.0.0.1:1' };
  expect((await sendPush(config, [target('1', 'aa')], message, nowhere)).get('1')).toBe('failed');
  const broken = { ...config, keyId: 'OTHER', privateKey: 'nonsense' };
  expect((await sendPush(broken, [target('1', 'aa')], message, { ...nowhere, production: host })).get('1')).toBe('failed');
});

it('is not configured until all three settings are present', () => {
  const saved = { ...process.env };
  Object.assign(process.env, { APNS_KEY_ID: 'k', APNS_TEAM_ID: 't' });
  delete process.env.APNS_PRIVATE_KEY;
  expect(getApnsConfig()).toBeNull();
  process.env.APNS_PRIVATE_KEY = 'a\\nb';
  expect(getApnsConfig()).toMatchObject({ privateKey: 'a\nb', bundleId: 'com.rebelshops.admin' });
  process.env = saved;
});
