/** For tests of code that must not need a second connection while it holds one. */

import { db } from '../connection';

/**
 * Run something with a small pool. Whatever waits for a connection that never comes free fails after 1.5 seconds.
 *
 * @param connections - Size of the pool.
 * @param run - What to run.
 * @returns What it returned.
 */
export async function withConnections<T>(connections: number, run: () => Promise<T>): Promise<T> {
  const { DB_POOL_SIZE, DB_CONNECTION_TIMEOUT } = process.env;
  await db.close();
  Object.assign(process.env, { DB_POOL_SIZE: String(connections), DB_CONNECTION_TIMEOUT: '1500' });
  try {
    return await run();
  } finally {
    await db.close();
    for (const [name, value] of Object.entries({ DB_POOL_SIZE, DB_CONNECTION_TIMEOUT })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}
