/**
 * `npm run dev:mock` — the dev server with nothing external behind it: development sign-in instead
 * of Google, and an in-memory ShipStation. Playwright starts this too.
 */

import { spawn } from 'node:child_process';
import { MOCK_API_KEY, startMockShipStation } from './mock-shipstation.mjs';

const port = Number(process.env.MOCK_SHIPSTATION_PORT ?? 4010);
const server = await startMockShipStation(port);
console.log(`Mock ShipStation on http://127.0.0.1:${port} — connect with the key ${MOCK_API_KEY}`);

const next = spawn('npx', ['next', 'dev', '--turbopack'], {
  stdio: 'inherit',
  env: { ...process.env, ALLOW_DEV_LOGIN: 'true', SHIPSTATION_MOCK_URL: `http://127.0.0.1:${port}` },
});

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => next.kill(signal));
next.on('exit', (code) => {
  server.close();
  process.exit(code ?? 0);
});
