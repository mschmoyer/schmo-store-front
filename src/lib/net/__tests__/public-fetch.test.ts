/**
 * @jest-environment node
 */

/**
 * The real client against a real local server. Only two things are swapped: DNS answers come from a
 * table, and the socket goes to the local server after recording where it was told to go.
 */

import type { LookupAddress } from 'node:dns';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type https from 'node:https';
import type { AddressInfo } from 'node:net';
import { brotliCompressSync, gzipSync } from 'node:zlib';

import { fetchPublic, PublicFetchError, type PublicFetchOptions } from '../public-fetch';

const PUBLIC: LookupAddress = { address: '93.184.216.34', family: 4 };

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

let handler: Handler = () => undefined;
let port = 0;
const server = http.createServer((request, response) => handler(request, response));

/** The addresses each connection was pinned to, in order. */
let dialled: string[][] = [];
/** Host names looked up, in order. */
let resolved: string[] = [];
let dns: Record<string, LookupAddress[]> = {};

const requestImpl = ((options: http.RequestOptions, callback: (r: IncomingMessage) => void) => {
  options.lookup!(options.hostname!, { all: true }, (_error, addresses) => {
    dialled.push((addresses as LookupAddress[]).map(({ address }) => address));
  });
  return http.request(
    { ...options, protocol: 'http:', port, lookup: (_h, how, done) =>
      how.all
        ? (done as (e: null, a: LookupAddress[]) => void)(null, [{ address: '127.0.0.1', family: 4 }])
        : done(null, '127.0.0.1', 4) },
    callback
  );
}) as unknown as typeof https.request;

const get = (url: string, over: Partial<PublicFetchOptions> = {}) =>
  fetchPublic(url, {
    accept: 'text/html',
    maxBytes: 10_000,
    timeoutMs: 2_000,
    resolveImpl: async (host) => {
      resolved.push(host);
      if (!dns[host]) throw new Error('ENOTFOUND');
      return dns[host];
    },
    requestImpl,
    ...over,
  });

const failure = async (promise: Promise<unknown>): Promise<PublicFetchError> => {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught
  );
  expect(error).toBeInstanceOf(PublicFetchError);
  return error as PublicFetchError;
};

beforeAll((done) => {
  server.listen(0, '127.0.0.1', () => {
    port = (server.address() as AddressInfo).port;
    done();
  });
});
afterAll((done) => {
  server.closeAllConnections();
  server.close(() => done());
});
beforeEach(() => {
  dialled = [];
  resolved = [];
  dns = { 'shop.example': [PUBLIC], 'www.shop.example': [{ address: '93.184.216.35', family: 4 }] };
  handler = (_request, response) => response.setHeader('content-type', 'text/html').end('<p>hi</p>');
});

describe('fetchPublic', () => {
  it('returns the page and sends nothing that identifies anyone', async () => {
    let headers: http.IncomingHttpHeaders = {};
    handler = (request, response) => {
      headers = request.headers;
      response.setHeader('content-type', 'text/html; charset=UTF-8').end('<p>hi</p>');
    };
    const page = await get('shop.example/cap?x=1');
    expect(page.body.toString()).toBe('<p>hi</p>');
    expect(page.contentType).toBe('text/html; charset=utf-8');
    expect(page.url.href).toBe('https://shop.example/cap?x=1');
    expect(headers.host).toMatch(/^shop\.example(:\d+)?$/);
    expect(headers).not.toHaveProperty('cookie');
    expect(headers).not.toHaveProperty('authorization');
    expect(headers).not.toHaveProperty('referer');
  });

  describe('where it may go', () => {
    it.each(['127.0.0.1', '10.0.0.5', '169.254.169.254', '::1', '::ffff:10.0.0.5', 'fd00::1'])(
      'never connects to a public name that points at %s',
      async (address) => {
        dns['shop.example'] = [{ address, family: address.includes(':') ? 6 : 4 }];
        expect((await failure(get('https://shop.example/'))).reason).toBe('not-public');
        expect(dialled).toEqual([]);
      }
    );

    it('refuses a name when only one of its addresses is private', async () => {
      dns['shop.example'] = [PUBLIC, { address: '10.0.0.5', family: 4 }];
      expect((await failure(get('https://shop.example/'))).reason).toBe('not-public');
      expect(dialled).toEqual([]);
    });

    it('dials the address it checked, so a second DNS answer cannot change it', async () => {
      const answers = [[PUBLIC], [{ address: '127.0.0.1', family: 4 }]];
      await get('https://shop.example/', { resolveImpl: async () => answers.shift()! });
      expect(dialled).toEqual([[PUBLIC.address]]);
      expect(answers).toHaveLength(1);
    });

    it('does not look up or connect to an address written into the URL', async () => {
      expect((await failure(get('https://169.254.169.254/latest/meta-data/'))).reason).toBe('not-public');
      expect(resolved).toEqual([]);
      expect(dialled).toEqual([]);
    });

    it('says the same thing for a private address and a name that does not exist', async () => {
      dns['inside.example'] = [{ address: '10.0.0.5', family: 4 }];
      const inside = await failure(get('https://inside.example/'));
      const missing = await failure(get('https://missing.example/'));
      expect(inside.message).toBe(missing.message);
    });
  });

  describe('redirects', () => {
    const redirectTo = (location: string): void => {
      handler = (request, response) => {
        if (request.url === '/start') response.writeHead(302, { location }).end();
        else response.setHeader('content-type', 'text/html').end('arrived');
      };
    };

    it('follows one to another public host, checking and pinning that host too', async () => {
      redirectTo('http://www.shop.example/cap');
      const page = await get('https://shop.example/start');
      expect(page.url.href).toBe('https://www.shop.example/cap');
      expect(page.body.toString()).toBe('arrived');
      expect(resolved).toEqual(['shop.example', 'www.shop.example']);
      expect(dialled).toEqual([['93.184.216.34'], ['93.184.216.35']]);
    });

    it.each([
      'http://169.254.169.254/latest/meta-data/', 'https://127.0.0.1/', 'https://[::1]/', 'https://localhost/',
      'https://2130706433/', 'https://shop.example:6379/', 'file:///etc/passwd', 'https://rebound.example/',
    ])('stops at one to %s', async (location) => {
      dns['rebound.example'] = [{ address: '192.168.0.10', family: 4 }];
      redirectTo(location);
      expect((await failure(get('https://shop.example/start'))).reason).toBe('not-public');
      expect(dialled).toHaveLength(1);
    });

    it('checks the same host again on the way back', async () => {
      const answers = [[PUBLIC], [{ address: '10.0.0.5', family: 4 }]];
      redirectTo('/next');
      const error = await failure(get('https://shop.example/start', { resolveImpl: async () => answers.shift()! }));
      expect(error.reason).toBe('not-public');
      expect(dialled).toHaveLength(1);
    });

    it('gives up on a loop', async () => {
      handler = (_request, response) => response.writeHead(301, { location: '/again' }).end();
      expect((await failure(get('https://shop.example/'))).reason).toBe('redirects');
      expect(dialled).toHaveLength(6);
    });
  });

  describe('how much it reads', () => {
    it('refuses a declared length over the limit without reading it', async () => {
      handler = (_request, response) => {
        response.writeHead(200, { 'content-type': 'text/html', 'content-length': '999999' });
        response.flushHeaders();
      };
      expect((await failure(get('https://shop.example/'))).reason).toBe('too-large');
    });

    it('stops an undeclared body at the limit', async () => {
      handler = (_request, response) => {
        response.setHeader('content-type', 'text/html');
        const feed = setInterval(() => response.write('x'.repeat(4_000)), 5);
        response.on('close', () => clearInterval(feed));
      };
      expect((await failure(get('https://shop.example/'))).reason).toBe('too-large');
    });

    it.each([
      ['gzip', gzipSync],
      ['br', brotliCompressSync],
    ] as const)('reads %s, and counts what it unpacks to', async (encoding, compress) => {
      const send = (text: string): void => {
        handler = (_request, response) =>
          response
            .writeHead(200, { 'content-type': 'text/html', 'content-encoding': encoding })
            .end(compress(Buffer.from(text)));
      };
      send('<p>small</p>');
      expect((await get('https://shop.example/')).body.toString()).toBe('<p>small</p>');
      send('0'.repeat(5_000_000));
      expect((await failure(get('https://shop.example/'))).reason).toBe('too-large');
    });

    it('stops compressed input that never unpacks to anything', async () => {
      const empty = gzipSync(Buffer.alloc(0));
      handler = (_request, response) => {
        response.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
        const feed = setInterval(() => response.write(Buffer.concat(Array(100).fill(empty))), 5);
        response.on('close', () => clearInterval(feed));
      };
      expect((await failure(get('https://shop.example/'))).reason).toBe('too-large');
    });

    it('refuses an encoding it does not know', async () => {
      handler = (_request, response) =>
        response.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'zstd' }).end('x');
      expect((await failure(get('https://shop.example/'))).reason).toBe('type');
    });

    it('refuses a type the caller did not ask for', async () => {
      handler = (_request, response) => response.setHeader('content-type', 'application/pdf').end('%PDF');
      const error = await failure(get('https://shop.example/', { acceptType: (type) => type === 'text/html' }));
      expect(error.reason).toBe('type');
    });
  });

  describe('how long it waits', () => {
    const quick = { timeoutMs: 150 };

    it('for a lookup', async () => {
      const error = await failure(get('https://shop.example/', { ...quick, resolveImpl: () => new Promise(() => undefined) }));
      expect(error.reason).toBe('timeout');
    });

    it('for headers', async () => {
      handler = () => undefined;
      expect((await failure(get('https://shop.example/', quick))).reason).toBe('timeout');
    });

    it('for a body that arrives a byte at a time', async () => {
      handler = (_request, response) => {
        response.setHeader('content-type', 'text/html');
        const drip = setInterval(() => response.write('x'), 20);
        response.on('close', () => clearInterval(drip));
      };
      expect((await failure(get('https://shop.example/', quick))).reason).toBe('timeout');
    });

    it('across redirects, not for each one', async () => {
      handler = (_request, response) => {
        setTimeout(() => response.writeHead(302, { location: '/next' }).end(), 60);
      };
      expect((await failure(get('https://shop.example/', quick))).reason).toBe('timeout');
    });
  });

  it.each([
    [404, 'status'], [500, 'status'], [401, 'refused'], [403, 'refused'], [429, 'refused'], [451, 'refused'],
    [503, 'refused'],
  ])('takes a %i as the answer and does not ask again', async (status, reason) => {
    let asked = 0;
    handler = (_request, response) => {
      asked += 1;
      response.writeHead(status, { 'content-type': 'text/html', 'retry-after': '0' }).end('<h1>Trail Cap</h1>');
    };
    expect((await failure(get('https://shop.example/'))).reason).toBe(reason);
    expect(asked).toBe(1);
  });

  it('treats a robot check as a refusal even when the status says otherwise', async () => {
    handler = (_request, response) =>
      response.writeHead(200, { 'content-type': 'text/html', 'cf-mitigated': 'challenge' }).end('<h1>Cap</h1>');
    expect((await failure(get('https://shop.example/'))).reason).toBe('refused');
  });

  it('does not repeat a network error to the merchant', async () => {
    handler = (request) => request.socket.destroy();
    const error = await failure(get('https://shop.example/'));
    expect(error.reason).toBe('unreachable');
    expect(error.message).not.toMatch(/ECONN|socket|127\.0/i);
  });
});
