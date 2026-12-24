/** An in-memory ShipStation account that behaves as the live API was observed to on 2026-12-23. */

import { randomUUID } from 'node:crypto';

/** A JSON object, as sent or stored. */
export type Json = Record<string, unknown>;

/** The fake account's contents, and what was asked of it. */
export interface Fake {
  shipments: Json[];
  labels: Json[];
  fulfillments: Json[];
  products: Json[];
  hooks: Json[];
  calls: string[];
  /** Statuses for the next creates: `lost` creates the order and then drops the connection. */
  createFaults: Array<number | 'lost'>;
  network: { fetchImpl: typeof fetch; sleepImpl: () => Promise<void> };
}

/**
 * Build a fake ShipStation account.
 *
 * @returns The account, and the network primitives that reach it.
 */
export function fakeShipStation(): Fake {
  const fake: Fake = {
    shipments: [], labels: [], fulfillments: [], products: [], hooks: [], calls: [], createFaults: [],
    network: { fetchImpl: fetch, sleepImpl: async () => undefined },
  };
  const json = (body: unknown, status = 200) =>
    new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

  fake.network.fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    fake.calls.push(`${method} ${url.pathname}`);

    if (url.pathname === '/v2/shipments' && method === 'POST') {
      const fault = fake.createFaults.shift();
      if (typeof fault === 'number') return json({ errors: [{ message: 'Upstream trouble' }] }, fault);
      const [sent] = (JSON.parse(String(init?.body)) as { shipments: Json[] }).shipments;
      const shipment = { ...sent, shipment_id: `se-${randomUUID()}`, shipment_status: 'pending', errors: [] };
      fake.shipments.push(shipment);
      if (fault === 'lost') throw new TypeError('fetch failed');
      return json({ has_errors: false, shipments: [shipment] });
    }
    if (url.pathname === '/v2/shipments') {
      const wanted = url.searchParams.get('external_shipment_id');
      return json({ shipments: fake.shipments.filter((row) => row.external_shipment_id === wanted) });
    }
    if (url.pathname.startsWith('/v2/environment/webhooks')) {
      if (method === 'GET') return json(fake.hooks);
      if (method === 'DELETE') {
        fake.hooks = fake.hooks.filter((hook) => !url.pathname.endsWith(`/${hook.webhook_id}`));
        return json(undefined, 204);
      }
      const hook = { ...(JSON.parse(String(init?.body)) as Json), webhook_id: String(fake.hooks.length + 1) };
      fake.hooks.push(hook);
      return json(hook);
    }
    if (url.pathname === '/v2/labels') return json({ labels: fake.labels });
    if (url.pathname === '/v2/fulfillments') return json({ fulfillments: fake.fulfillments });
    if (url.pathname === '/v2/products') return json({ products: fake.products, total: fake.products.length, pages: 1 });
    if (url.pathname === '/v2/warehouses') return json({ warehouses: [] });
    return json({ errors: [{ message: 'Not found' }] }, 404);
  }) as typeof fetch;
  return fake;
}
