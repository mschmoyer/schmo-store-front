/**
 * Which addresses the server may be sent to by a URL somebody typed.
 *
 * A server that fetches any URL is a way into whatever only the server can reach: the host's metadata
 * endpoint, its own loopback, a private network. These are the rules; `./public-fetch` applies them to
 * the first URL and to every redirect.
 */

import { BlockList, isIP } from 'node:net';

/** Longest URL accepted. */
const MAX_URL_LENGTH = 2048;

/** Names that only mean something inside a network, or are reserved and never resolve publicly. */
const INTERNAL_SUFFIXES = [
  'localhost', 'local', 'localdomain', 'internal', 'intranet', 'private', 'corp', 'lan', 'home',
  'home.arpa', 'in-addr.arpa', 'ip6.arpa', 'test', 'invalid', 'onion', 'alt',
];

/** IPv4 ranges that are not the public internet (IANA special-purpose registry, plus multicast). */
const NON_PUBLIC_V4: readonly [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, where cloud metadata services live
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.31.196.0', 24],
  ['192.52.193.0', 24],
  ['192.88.99.0', 24], // 6to4 relays
  ['192.168.0.0', 16],
  ['192.175.48.0', 24],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4], // reserved, and broadcast
];

/**
 * Exceptions inside 2000::/3, the only IPv6 space in public use. Everything outside it is refused
 * without being listed: loopback, private, link-local, and IPv4 dressed as IPv6.
 */
const NON_PUBLIC_V6: readonly [string, number][] = [
  ['2001::', 23], // protocol assignments, including Teredo, which embeds an IPv4 address
  ['2001:db8::', 32],
  ['2002::', 16], // 6to4, which embeds an IPv4 address
  ['2620:4f:8000::', 48],
  ['3fff::', 20],
];

const blockedV4 = new BlockList();
for (const [net, prefix] of NON_PUBLIC_V4) blockedV4.addSubnet(net, prefix, 'ipv4');
const blockedV6 = new BlockList();
for (const [net, prefix] of NON_PUBLIC_V6) blockedV6.addSubnet(net, prefix, 'ipv6');
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

/**
 * Whether an IP address is on the public internet.
 *
 * @param address - An IPv4 or IPv6 address, as DNS returned it.
 * @returns False for anything private, reserved, or not an address at all.
 */
export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !blockedV4.check(address, 'ipv4');
    case 6:
      return globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
    default:
      return false;
  }
}

/**
 * Turn typed text or a redirect target into a URL the server may look up, or refuse it.
 *
 * HTTPS on its standard port only. `http:` is upgraded instead of refused because people paste old
 * links; it is never spoken. IP addresses are refused outright: no shop lives at one, and a connection
 * to a literal address skips the DNS step where addresses are checked. The URL parser has already
 * turned disguises such as `0x7f.1` and `2130706433` into dotted form by then.
 *
 * @param input - The text, or a `Location` header.
 * @param base - What a relative redirect is relative to.
 * @returns The URL without its fragment, or null when it is not a public web address.
 */
export function parsePublicUrl(input: string, base?: URL): URL | null {
  const text = input.trim();
  if (text === '' || text.length > MAX_URL_LENGTH) return null;

  let url: URL;
  try {
    // "shop.example/cap" is what people type. A scheme is only added where there is none at all.
    url = new URL(base || /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`, base);
  } catch {
    return null;
  }

  if (url.protocol === 'http:' && url.port === '') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.port !== '') return null;
  if (url.username !== '' || url.password !== '') return null;

  const host = url.hostname.replace(/\.+$/, '').toLowerCase();
  if (host.startsWith('[') || isIP(host) !== 0 || !host.includes('.')) return null;
  if (INTERNAL_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) return null;

  url.hostname = host;
  url.hash = '';
  return url.href.length > MAX_URL_LENGTH ? null : url;
}
