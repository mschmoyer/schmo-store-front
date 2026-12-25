/**
 * Exit 0 when `node_modules` holds what `package-lock.json` asks for, 1 when `npm ci` is needed.
 *
 * Checking only that the folder exists let a cached install survive a pull that added a package, and
 * every admin page then failed to compile. npm records what it installed in
 * `node_modules/.package-lock.json`, so the two can be compared without running npm.
 */

const fs = require('fs');
const path = require('path');

const ROOT = process.argv[2] ?? path.join(__dirname, '..');

/**
 * Read the `packages` map of a lockfile.
 *
 * @param {string} file - Path relative to the root.
 * @returns {Record<string, { version?: string, optional?: boolean, devOptional?: boolean }>} Packages by path.
 */
const packagesIn = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8')).packages;

try {
  const wanted = packagesIn('package-lock.json');
  const installed = packagesIn('node_modules/.package-lock.json');
  const stale = Object.entries(wanted).some(([name, want]) => {
    if (name === '') return false;
    /* Optional packages for other platforms are never installed here. */
    if (!installed[name]) return !(want.optional || want.devOptional);
    return installed[name].version !== want.version;
  });
  process.exit(stale ? 1 : 0);
} catch {
  process.exit(1);
}
