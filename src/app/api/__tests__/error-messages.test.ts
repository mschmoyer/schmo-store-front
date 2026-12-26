/**
 * @jest-environment node
 */

/**
 * A caught message can be Postgres quoting a value or naming a table, so no route may put one in a response
 * as it is. `adminErrorResponse` and `publicMessage` (`src/lib/api`) decide what may be said.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const API = join(process.cwd(), 'src/app/api');

/** Cron routes answer only to the holder of `CRON_SECRET`. */
const routes = readdirSync(API, { recursive: true, encoding: 'utf8' }).filter(
  (file) => file.endsWith('route.ts') && !file.startsWith('cron')
);

it.each(routes)('%s does not pass on whatever it caught', (file) => {
  expect(readFileSync(join(API, file), 'utf8')).not.toMatch(
    /(message|error|details):\s*(error|err|e) instanceof Error\s*\?\s*(error|err|e)\.message/
  );
});
