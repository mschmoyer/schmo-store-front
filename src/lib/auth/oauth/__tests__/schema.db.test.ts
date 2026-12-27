/**
 * @jest-environment node
 */

/** The library's tables are made by our own migrations. An upgrade that needs another one fails here. */

jest.unmock('@/lib/database/connection');

import { getMigrations } from 'better-auth/db/migration';
import { getAuth } from '@/lib/auth/auth';
import { getPool } from '@/lib/database/connection';
import { isLocalDatabase } from '../../../../../tests/fixtures/app-sign-in';

(isLocalDatabase ? it : it.skip)('has every table and column the library expects', async () => {
  const { toBeCreated, toBeAdded } = await getMigrations(getAuth().options);
  expect(toBeCreated.map((table) => table.table)).toEqual([]);
  expect(toBeAdded.map((table) => `${table.table}: ${Object.keys(table.fields).join(', ')}`)).toEqual([]);
  await getPool().end();
});
