/**
 * Copies the version in `package.json` into the Xcode project, and stops if the bundle id moved.
 *
 * A bundle id is permanent from the first upload, and deleting and re-adding `ios/` would quietly
 * reset the project around it. The build number is left alone: Xcode raises it when it uploads.
 */

import { readFileSync, writeFileSync } from 'node:fs';

const BUNDLE_ID = 'com.rebelshops.admin';
const project = new URL('../ios/App/App.xcodeproj/project.pbxproj', import.meta.url);
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

const before = readFileSync(project, 'utf8');
const ids = [...before.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([^";]+)"?;/g)].map(([, id]) => id);
if (ids.length === 0 || ids.some((id) => id !== BUNDLE_ID)) {
  console.error(`The bundle id must be ${BUNDLE_ID}. Found: ${ids.join(', ') || 'none'}.`);
  process.exit(1);
}

const after = before.replace(/MARKETING_VERSION = [^;]+;/g, `MARKETING_VERSION = ${version};`);
if (after !== before) writeFileSync(project, after);
console.log(`iOS app ${version}`);
