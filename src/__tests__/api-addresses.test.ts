/**
 * @jest-environment node
 *
 * Every `/api/...` address written in `src` has a route behind it.
 *
 * A wrong address compiles, and a caller that swallows its errors hides the 404. The homepage's
 * visit tracker posted to a route that was never written, so it recorded nothing from the day it shipped.
 */
import fs from 'fs';
import path from 'path';

/** Addresses with no route in code nobody reaches. Delete the code, then its line here. */
const UNREACHED = [
  'src/hooks/useSlugGeneration.ts', // imported by nothing
  'src/lib/shipstation/utils.ts', // serves only the leftover Custom Store settings page, which nothing links to
];

/** Where sign-in is mounted: a base path and a cookie path, never an address to call. */
const BASE_PATHS = ['/api/auth'];

/** Every file under a folder, as a path from the repository root. */
const filesUnder = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.posix.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(file) : [file];
  });

const files = filesUnder('src');

const routes = files
  .filter((file) => /^src\/app\/api\/.*\/route\.ts$/.test(file))
  .map((file) => path.posix.dirname(file).slice('src/app/'.length).split('/'));

/** Whether a route answers this address. `*` stands for a value filled in at run time. */
function hasRoute(address: string): boolean {
  const parts = address.slice(1).split('/');
  return routes.some((route) => {
    const catchAll = route.findIndex((segment) => segment.startsWith('[...'));
    const fixed = catchAll === -1 ? route : route.slice(0, catchAll);
    if (catchAll === -1 ? parts.length !== route.length : parts.length < fixed.length) return false;
    return fixed.every((segment, i) => segment.startsWith('[') || parts[i] === '*' || parts[i] === segment);
  });
}

/** The addresses a file writes as string literals, without queries. A trailing slash marks a prefix. */
function addressesIn(file: string): string[] {
  const code = fs.readFileSync(file, 'utf8').replace(/^\s*(\*|\/\/|\/\*).*$/gm, '');
  return [...code.matchAll(/(['"`])(\/api\/(?:\$\{[^}]*\}|(?!\1)\S)*)\1/g)]
    .map((match) => match[2].replace(/\$\{[^}]*\}/g, '*').split('?')[0])
    .filter((address) => !address.endsWith('/') && !BASE_PATHS.includes(address));
}

it('finds the routes and the calls to them', () => {
  expect(hasRoute('/api/storefront/click')).toBe(true);
  expect(hasRoute('/api/analytics/landing')).toBe(false);
  expect(addressesIn('src/hooks/useStorefrontClickTracking.ts')).toContain('/api/storefront/click');
});

it('calls only addresses that exist', () => {
  const missing = files
    .filter((file) => /\.tsx?$/.test(file) && !/__tests__|\.test\./.test(file) && !UNREACHED.includes(file))
    .flatMap((file) => addressesIn(file).filter((address) => !hasRoute(address)).map((address) => `${file}: ${address}`));

  expect(missing).toEqual([]);
});
