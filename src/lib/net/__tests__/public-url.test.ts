/**
 * @jest-environment node
 */

import { isPublicAddress, parsePublicUrl } from '../public-url';

describe('isPublicAddress', () => {
  it.each([
    '93.184.216.34', '8.8.8.8', '1.1.1.1', '172.15.255.255', '172.32.0.1', '100.63.255.255',
    '100.128.0.1', '192.167.1.1', '223.255.255.255', '2606:4700:4700::1111', '2001:4860:4860::8888',
  ])('accepts %s', (address) => expect(isPublicAddress(address)).toBe(true));

  it.each([
    ['this host', '0.0.0.0'], ['loopback', '127.0.0.1'], ['loopback range', '127.8.8.8'],
    ['private', '10.0.0.1'], ['private', '172.16.0.1'], ['private', '172.31.255.255'],
    ['private', '192.168.1.1'], ['cloud metadata', '169.254.169.254'], ['carrier NAT', '100.100.100.200'],
    ['benchmarking', '198.19.0.1'], ['multicast', '224.0.0.1'], ['reserved', '250.0.0.1'],
    ['broadcast', '255.255.255.255'], ['IPv6 unspecified', '::'], ['IPv6 loopback', '::1'],
    ['mapped loopback', '::ffff:127.0.0.1'], ['mapped, in hex', '::ffff:7f00:1'],
    ['mapped public', '::ffff:8.8.8.8'], ['IPv4-compatible', '::127.0.0.1'],
    ['NAT64', '64:ff9b::7f00:1'], ['unique local', 'fd00:ec2::254'], ['unique local', 'fc00::1'],
    ['link-local', 'fe80::1'], ['multicast', 'ff02::1'], ['Teredo', '2001::1'],
    ['documentation', '2001:db8::1'], ['documentation', '3fff::1'], ['6to4 of 127.0.0.1', '2002:7f00:1::'],
    ['a name', 'example.com'], ['nothing', ''],
  ])('refuses %s: %s', (_, address) => expect(isPublicAddress(address)).toBe(false));
});

describe('parsePublicUrl', () => {
  it.each([
    ['https://shop.example/cap', 'https://shop.example/cap'],
    ['  shop.example/cap?v=1#reviews ', 'https://shop.example/cap?v=1'],
    ['http://shop.example/cap', 'https://shop.example/cap'],
    ['http://shop.example:80/cap', 'https://shop.example/cap'],
    ['https://SHOP.example./cap', 'https://shop.example/cap'],
    ['https://bücher.example/', 'https://xn--bcher-kva.example/'],
  ])('reads %s as %s', (input, href) => expect(parsePublicUrl(input)?.href).toBe(href));

  it.each([
    '', 'not a url', 'https://', 'ftp://shop.example/', 'file:///etc/passwd', 'javascript:alert(1)',
    'data:text/html,hi', 'gopher://shop.example/', 'https://shop.example:8443/', 'http://shop.example:443/',
    'https://user:pass@shop.example/', 'https://shop.example@127.0.0.1/', 'https://localhost/',
    'https://localhost./', 'https://app.localhost/', 'https://intranet/', 'https://db.internal/',
    'https://metadata.google.internal/', 'https://printer.local/', 'https://router.home.arpa/',
    'https://127.0.0.1/', 'https://127.1/', 'https://2130706433/', 'https://0x7f000001/',
    'https://0177.0.0.1/', 'https://127.0.0.1./', 'https://①②⑦.0.0.1/', 'https://169.254.169.254/latest/meta-data/',
    'https://8.8.8.8/', 'https://[::1]/', 'https://[::ffff:127.0.0.1]/', 'https://[2606:4700::1111]/',
    `https://shop.example/${'a'.repeat(2100)}`,
  ])('refuses %s', (input) => expect(parsePublicUrl(input)).toBeNull());

  it('resolves a redirect against the page it came from, under the same rules', () => {
    const base = new URL('https://shop.example/a/b');
    expect(parsePublicUrl('../c', base)?.href).toBe('https://shop.example/c');
    expect(parsePublicUrl('//cdn.example/x.png', base)?.href).toBe('https://cdn.example/x.png');
    expect(parsePublicUrl('//127.0.0.1/x', base)).toBeNull();
    expect(parsePublicUrl('http://[::1]/', base)).toBeNull();
    expect(parsePublicUrl('file:///etc/passwd', base)).toBeNull();
  });
});
