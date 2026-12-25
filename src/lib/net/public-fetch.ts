/**
 * Fetching a URL that somebody else chose.
 *
 * Use this, never `fetch`, for any address a merchant typed or a fetched page contained. What it adds:
 *
 * - Every hop is checked, not only the first. A public page can redirect to a private address.
 * - The address that was checked is the address that is dialled. `fetch` would look the name up again,
 *   and a hostile DNS server can answer differently the second time.
 * - One deadline covers lookup, connection, redirects and body, so a server that drips a byte at a
 *   time cannot hold the function open.
 * - Size is counted after decompression, so a small response cannot unpack into a huge one.
 * - No cookies, credentials or referrer are sent, and nothing is kept from one hop to the next.
 *
 * A site that says no is taken at its word: a refusal, a sign-in, a rate limit or a robot check ends the
 * attempt. Nothing here retries, waits one out, or presents itself as a person's browser.
 */

import type { LookupAddress, LookupAllOptions, LookupOneOptions } from 'node:dns';
import { lookup } from 'node:dns/promises';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import type { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip } from 'node:zlib';

import { AdminApiError } from '@/lib/api/AdminApiError';

import { isPublicAddress, parsePublicUrl } from './public-url';

/** Redirects followed before giving up. */
const MAX_REDIRECTS = 5;

/** Says what this is without naming a person or pretending to be a browser. */
export const USER_AGENT = 'Mozilla/5.0 (compatible; ProductPageImporter/1.0)';

/** Why a fetch failed. For logs and tests; merchants read the message. */
export type PublicFetchFailure =
  | 'not-public'
  | 'not-found'
  | 'refused'
  | 'redirects'
  | 'status'
  | 'timeout'
  | 'too-large'
  | 'type'
  | 'unreachable';

/** A fetch that did not work, with a message a merchant can read. */
export class PublicFetchError extends AdminApiError {
  /**
   * @param reason - What went wrong.
   * @param message - What to tell the merchant. Never the underlying error, which can describe a network.
   */
  constructor(
    readonly reason: PublicFetchFailure,
    message: string
  ) {
    super(message, 422);
    this.name = 'PublicFetchError';
  }
}

/** What to fetch and how much of it. */
export interface PublicFetchOptions {
  /** The `Accept` header. */
  accept: string;
  /** Most bytes to read, after decompression. */
  maxBytes: number;
  /** Time allowed for everything, redirects included. */
  timeoutMs: number;
  /** Refuse a response by its media type before reading it. */
  acceptType?: (mediaType: string) => boolean;
  /** Injected in tests. */
  resolveImpl?: (host: string) => Promise<LookupAddress[]>;
  /** Injected in tests. */
  requestImpl?: typeof https.request;
}

/** A successful response, fully read. */
export interface PublicResponse {
  /** Where it was found, after redirects. */
  url: URL;
  /** The whole `Content-Type` header, lower-case. */
  contentType: string;
  body: Buffer;
}

/* One sentence for a private address, an internal name and a name that does not exist. Telling them
 * apart would let the box be used to ask what is on our network. */
const NOT_PUBLIC = 'We could not find a public website at that address. Check the link and try again.';

/**
 * Fetch a public HTTPS URL.
 *
 * @param input - The address. Untrusted.
 * @param options - {@link PublicFetchOptions}
 * @returns The response.
 * @throws {PublicFetchError} For any failure, network errors included.
 */
export async function fetchPublic(input: string, options: PublicFetchOptions): Promise<PublicResponse> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), options.timeoutMs);

  try {
    let url = parsePublicUrl(input);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (!url) throw new PublicFetchError('not-public', NOT_PUBLIC);
      const addresses = await publicAddresses(url.hostname, options, deadline.signal);
      const response = await open(url, addresses, options, deadline.signal);
      const status = response.statusCode ?? 0;

      if (status >= 300 && status < 400 && response.headers.location) {
        response.destroy();
        url = parsePublicUrl(response.headers.location, url);
        continue;
      }
      return { url, ...(await read(response, status, options)) };
    }
    throw new PublicFetchError('redirects', 'That link redirects too many times. Try the address it ends on.');
  } catch (error) {
    if (deadline.signal.aborted) {
      throw new PublicFetchError('timeout', 'That site took too long to answer. Try again in a moment.');
    }
    if (error instanceof PublicFetchError) throw error;
    throw new PublicFetchError('unreachable', 'We could not connect to that site.');
  } finally {
    clearTimeout(timer);
    /* Ends anything still open, such as the body of a response that was refused by its headers. */
    deadline.abort();
  }
}

/**
 * Look a host up, and refuse it if any answer is not public.
 *
 * Any, rather than keeping the good ones: a name that mixes the two is misconfigured or hostile.
 *
 * @param host - The host name.
 * @param options - For the injected resolver.
 * @param signal - The deadline. A lookup cannot be cancelled, so it is raced.
 * @returns The addresses to connect to.
 */
async function publicAddresses(
  host: string,
  options: PublicFetchOptions,
  signal: AbortSignal
): Promise<LookupAddress[]> {
  const resolve = options.resolveImpl ?? ((name: string) => lookup(name, { all: true }));
  const expired = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('Deadline passed')), { once: true });
  });
  /* The race settles first in the ordinary case; without this the later rejection is unhandled. */
  expired.catch(() => undefined);

  let addresses: LookupAddress[];
  try {
    addresses = await Promise.race([resolve(host), expired]);
  } catch {
    throw new PublicFetchError('not-found', NOT_PUBLIC);
  }
  if (addresses.length === 0 || !addresses.every(({ address }) => isPublicAddress(address))) {
    throw new PublicFetchError('not-public', NOT_PUBLIC);
  }
  return addresses;
}

/**
 * Send one GET to one of the checked addresses and wait for the headers.
 *
 * @param url - The hop.
 * @param addresses - Its checked addresses.
 * @param options - Headers and the injected transport.
 * @param signal - The deadline.
 * @returns The response, unread.
 */
function open(
  url: URL,
  addresses: LookupAddress[],
  options: PublicFetchOptions,
  signal: AbortSignal
): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = (options.requestImpl ?? https.request)(
      {
        protocol: 'https:',
        hostname: url.hostname,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        // No pooled connection: one opened for another purpose was not checked here.
        agent: false,
        signal,
        // The pin. The name still goes into SNI, the certificate check and the Host header.
        lookup: (
          _host: string,
          how: LookupOneOptions | LookupAllOptions,
          done: (error: null, address: string | LookupAddress[], family?: number) => void
        ) => {
          if (how.all) done(null, addresses);
          else done(null, addresses[0].address, addresses[0].family);
        },
        headers: {
          accept: options.accept,
          'accept-encoding': 'gzip, br',
          'accept-language': 'en-US,en;q=0.8',
          'user-agent': USER_AGENT,
        },
      },
      (response) => {
        /* A response refused by its headers is never read, and an unheard error event ends the process. */
        response.on('error', () => undefined);
        resolve(response);
      }
    );
    request.on('error', reject);
    request.end();
  });
}

/**
 * Check a response and read it, within the size limit.
 *
 * @param response - The response, unread.
 * @param status - Its status.
 * @param options - Limits and the type check.
 * @returns The type and the decompressed body.
 */
async function read(
  response: IncomingMessage,
  status: number,
  options: PublicFetchOptions
): Promise<{ contentType: string; body: Buffer }> {
  if (status === 404 || status === 410) {
    throw new PublicFetchError('status', 'That address does not exist on the site any more.');
  }
  if (status === 401 || status === 407) {
    throw new PublicFetchError('refused', 'That page needs a sign-in, so we cannot read it.');
  }
  if (status === 429) {
    throw new PublicFetchError('refused', 'That site is limiting how often it can be read, so we stopped.');
  }
  // Cloudflare marks a robot check with this header, whatever the status.
  if ([403, 405, 406, 451, 503].includes(status) || response.headers['cf-mitigated']) {
    throw new PublicFetchError('refused', 'That site does not let automated tools read this page.');
  }
  if (status < 200 || status >= 300) {
    throw new PublicFetchError('status', `That site answered with an error (${status}).`);
  }

  const contentType = (response.headers['content-type'] ?? '').toLowerCase();
  if (options.acceptType && !options.acceptType(contentType.split(';')[0].trim())) {
    throw new PublicFetchError('type', 'That link does not open the kind of file we expected.');
  }

  const tooLarge = (): PublicFetchError =>
    new PublicFetchError(
      'too-large',
      `That is larger than we can read (${Math.round(options.maxBytes / 1_000_000)} MB).`
    );
  if (Number(response.headers['content-length']) > options.maxBytes) throw tooLarge();

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of decompress(response, options.maxBytes, tooLarge) as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > options.maxBytes) throw tooLarge();
    chunks.push(chunk);
  }
  return { contentType, body: Buffer.concat(chunks) };
}

/**
 * Undo the response's `Content-Encoding`.
 *
 * @param response - The response.
 * @param maxBytes - Most compressed bytes to take. A stream of empty blocks unpacks to nothing, so it
 *   would never reach a limit counted only on the way out.
 * @param tooLarge - Builds the error for passing it.
 * @returns A stream of the original bytes.
 */
function decompress(response: IncomingMessage, maxBytes: number, tooLarge: () => Error): Readable {
  const encoding = (response.headers['content-encoding'] ?? '').trim().toLowerCase();
  if (encoding === '' || encoding === 'identity') return response;
  if (!['gzip', 'x-gzip', 'br'].includes(encoding)) {
    throw new PublicFetchError('type', 'That site answered in a form we cannot read.');
  }

  const decoder = encoding === 'br' ? createBrotliDecompress() : createGunzip();
  let received = 0;
  response.on('data', (chunk: Buffer) => {
    received += chunk.length;
    if (received > maxBytes) decoder.destroy(tooLarge());
  });
  /* `pipe` does not pass errors on, and a cut connection would leave the reader waiting. */
  response.on('error', (error) => decoder.destroy(error));
  return response.pipe(decoder);
}
