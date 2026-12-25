/**
 * @jest-environment node
 */

/** The development login must need every one of its conditions, and same-origin checks must fail closed. */

import { isDevLoginEnabled } from '../env';
import { isSameOriginRequest, safeReturnPath } from '../request-origin';
import { shipStationBaseUrl } from '@/lib/shipstation/baseUrl';

const original = process.env;
const LOCAL = {
  NODE_ENV: 'development',
  ALLOW_DEV_LOGIN: 'true',
  DATABASE_URL: 'postgresql://postgres@127.0.0.1:5432/rebelshops',
};

/** Replace the environment for one case. */
function withEnv(env: Record<string, string | undefined>): void {
  process.env = { ...env } as unknown as NodeJS.ProcessEnv;
}

afterEach(() => {
  process.env = original;
});

describe('isDevLoginEnabled', () => {
  it('is on for a local dev server that opted in', () => {
    withEnv(LOCAL);
    expect(isDevLoginEnabled()).toBe(true);
  });

  it.each([
    ['a production build', { NODE_ENV: 'production' }],
    ['the test runner', { NODE_ENV: 'test' }],
    ['no opt-in', { ALLOW_DEV_LOGIN: undefined }],
    ['a loose opt-in', { ALLOW_DEV_LOGIN: '1' }],
    ['Vercel', { VERCEL: '1' }],
    ['a Vercel preview', { VERCEL_ENV: 'preview' }],
    ['a Neon database', { NEON_DATABASE_URL: 'postgresql://x@y.neon.tech/z' }],
    ['a remote database', { DATABASE_URL: 'postgresql://u:p@db.example.com/z' }],
    ['a host that only looks local', { DATABASE_URL: 'postgresql://u:p@localhost.example.com/z' }],
    ['a missing database', { DATABASE_URL: undefined }],
  ])('is off with %s', (_name, change) => {
    withEnv({ ...LOCAL, ...change });
    expect(isDevLoginEnabled()).toBe(false);
  });
});

describe('shipStationBaseUrl', () => {
  it.each([
    ['production', 'http://127.0.0.1:4010', 'https://api.shipstation.com'],
    ['development', 'https://evil.example', 'https://api.shipstation.com'],
    ['development', 'http://127.0.0.1:4010', 'http://127.0.0.1:4010'],
  ])('in %s with %s calls %s', (NODE_ENV, SHIPSTATION_MOCK_URL, expected) => {
    withEnv({ NODE_ENV, SHIPSTATION_MOCK_URL });
    expect(shipStationBaseUrl()).toBe(expected);
  });
});

describe('isSameOriginRequest', () => {
  const post = (headers: Record<string, string>): Request =>
    new Request('https://rebelshops.com/api/x', { method: 'POST', headers: { host: 'rebelshops.com', ...headers } });

  it.each([
    ['its own origin', { origin: 'https://rebelshops.com' }, true],
    ['a same-origin fetch', { 'sec-fetch-site': 'same-origin' }, true],
    ['another site', { origin: 'https://evil.example' }, false],
    ['a sibling subdomain', { 'sec-fetch-site': 'same-site' }, false],
    ['a null origin', { origin: 'null' }, false],
    ['no origin at all', {}, false],
  ])('%s', (_name, headers, expected) => {
    expect(isSameOriginRequest(post(headers as Record<string, string>))).toBe(expected);
  });
});

describe('safeReturnPath', () => {
  it.each([
    ['/admin/orders?x=1', '/admin/orders?x=1'],
    ['https://evil.example', '/admin'],
    ['//evil.example', '/admin'],
    ['/\\evil.example', '/admin'],
    ['/\t/evil.example', '/admin'],
    ['/.//evil.example', '/admin'],
    ['/a/..//evil.example', '/admin'],
    ['/%2e//evil.example/login', '/admin'],
    ['/.\\/evil.example', '/admin'],
    ['/a//b', '/a//b'],
    ['javascript:alert(1)', '/admin'],
    [undefined, '/admin'],
  ])('%s becomes %s', (value, expected) => {
    expect(safeReturnPath(value, '/admin')).toBe(expected);
  });
});
