/**
 * A stand-in for the ShipStation V2 API, for local development and end-to-end tests.
 *
 * Where it can mislead, it copies the real API's behaviour as observed on 2026-12-23: duplicates are
 * accepted, a missing weight becomes zero, tracking is never on the shipment, and the inventory
 * collections page by cursor. Product ids are integers, as ShipStation's reference has them.
 *
 * Signing in and the MCP server are in `mock-shipstation-mcp.mjs`, and work on the same account.
 *
 * Started by `npm run dev:mock`. Holds everything in memory and writes nothing. Reached only when
 * `SHIPSTATION_MOCK_URL` is set under `next dev` (`src/lib/shipstation/baseUrl.ts`).
 */

import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { mockShipStationMcp } from './mock-shipstation-mcp.mjs';

/** The only key it accepts, so the rejected-key path can be exercised too. Not a credential. */
export const MOCK_API_KEY = 'mock-shipstation-key-for-local-use';

const PRODUCTS = [
  ['MOCK-MUG-01', 'Enamel Camp Mug', 18, 42],
  ['MOCK-TEE-01', 'Heavyweight Tee', 32, 120],
  ['MOCK-CAP-01', 'Five Panel Cap', 28, 0],
  ['MOCK-BAG-01', 'Canvas Tote', 24, 65],
  ['MOCK-PEN-01', 'Brass Pen', 45, 8],
].map(([sku, name, price, stock], index) => ({
  product_id: 1001 + index,
  sku,
  name,
  description: `${name}, from the mock ShipStation catalogue.`,
  price: { amount: price, currency: 'usd' },
  customs_value: { amount: price, currency: 'usd' },
  active: true,
  weight: { value: sku === 'MOCK-PEN-01' ? 0 : 12, unit: 'ounce' },
  stock,
}));

const ADDRESS = {
  name: 'Mock Warehouse',
  phone: '555-0100',
  address_line1: '1 Example Way',
  city_locality: 'Austin',
  state_province: 'TX',
  postal_code: '78701',
  country_code: 'US',
};

const COLLECTIONS = {
  '/v2/warehouses': [
    'warehouses',
    [{ warehouse_id: 'se-1', name: 'Mock Warehouse', is_default: true, origin_address: ADDRESS, return_address: ADDRESS }],
  ],
  '/v2/carriers': ['carriers', [{ carrier_id: 'se-100', carrier_code: 'stamps_com', friendly_name: 'Mock USPS' }]],
  '/v2/products': ['products', PRODUCTS.map(({ stock: _stock, ...product }) => product)],
  '/v2/inventory': [
    'inventory',
    PRODUCTS.map(({ sku, stock }) => ({
      sku,
      available: stock,
      on_hand: stock,
      allocated: 0,
      inventory_warehouse_id: 'se-iw-1',
      inventory_location_id: 'se-il-1',
    })),
  ],
  '/v2/inventory_warehouses': ['inventory_warehouses', [{ inventory_warehouse_id: 'se-iw-1', name: 'Mock Warehouse' }]],
  '/v2/inventory_locations': [
    'inventory_locations',
    [{ inventory_location_id: 'se-il-1', inventory_warehouse_id: 'se-iw-1', name: 'Shelf A' }],
  ],
};

/**
 * Start the mock.
 *
 * @param {number} port - Loopback port to listen on.
 * @returns {Promise<import('node:http').Server>} The listening server.
 */
export function startMockShipStation(port) {
  const shipments = [];
  const webhooks = [];
  const labels = [];
  const fulfillments = [];
  let nextId = 1;
  const origin = `http://127.0.0.1:${port}`;
  const mcp = mockShipStationMcp({
    origin,
    api: (path, init) => fetch(`${origin}${path}`, { ...init, headers: { 'api-key': MOCK_API_KEY } }),
  });

  const server = createServer(async (request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(body === undefined ? '' : JSON.stringify(body));
    };
    const url = new URL(request.url, 'http://mock');

    if (!url.pathname.startsWith('/v2/')) {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const answer = await mcp.handle(
        new Request(new URL(request.url, origin), {
          method: request.method,
          headers: request.headers,
          body: chunks.length ? Buffer.concat(chunks) : undefined,
        })
      ).catch((error) => new Response(error.message, { status: 400 }));
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      return response.end(Buffer.from(await answer.arrayBuffer()));
    }

    if (request.headers['api-key'] !== MOCK_API_KEY) {
      return send(401, { errors: [{ error_code: 'unauthorized', message: 'The API key is invalid.' }] });
    }

    let body = {};
    if (request.method === 'POST') {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      try {
        body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
      } catch {
        return send(400, { errors: [{ message: 'Invalid JSON.' }] });
      }
    }

    const page = (key, rows) => {
      const size = Number(url.searchParams.get('page_size') ?? 100);
      const number = Number(url.searchParams.get('page') ?? 1);
      const pages = Math.max(1, Math.ceil(rows.length / size));
      send(200, { [key]: rows.slice((number - 1) * size, number * size), total: rows.length, page: number, pages });
    };

    const since = (rows, parameter) => {
      const from = url.searchParams.get(parameter);
      return from ? rows.filter((row) => row.created_at >= from) : rows;
    };

    if (url.pathname === '/v2/shipments') {
      if (request.method === 'GET') {
        const external = url.searchParams.get('external_shipment_id');
        return page(
          'shipments',
          external ? shipments.filter((row) => row.external_shipment_id === external) : shipments
        );
      }
      const created = (body.shipments ?? []).map((shipment) => ({
        ...shipment,
        shipment_id: `se-shipment-${nextId++}`,
        shipment_status: 'pending',
        packages: shipment.packages ?? [{ weight: { value: 0, unit: 'ounce' } }],
        errors: [],
      }));
      shipments.push(...created);
      return send(200, { has_errors: false, shipments: created });
    }

    if (url.pathname === '/v2/fulfillments') {
      if (request.method === 'GET') return page('fulfillments', since(fulfillments, 'create_date_start'));
      const created = (body.fulfillments ?? []).map((item) => {
        const shipment = shipments.find((row) => row.shipment_id === item.shipment_id);
        if (shipment) shipment.shipment_status = 'label_purchased';
        const now = new Date().toISOString();
        return {
          fulfillment_id: `se-fulfillment-${nextId++}`,
          shipment_id: item.shipment_id,
          shipment_number: shipment?.external_shipment_id,
          tracking_number: item.tracking_number,
          fulfillment_carrier_friendly_name: item.carrier_code,
          fulfillment_provider_code: 'external',
          ship_date: item.ship_date ?? now,
          created_at: now,
          voided: false,
        };
      });
      fulfillments.push(...created);
      return send(200, { has_errors: false, fulfillments: created });
    }

    if (url.pathname === '/v2/labels' && request.method === 'GET') {
      return page('labels', since(labels, 'created_at_start'));
    }

    const labelFor = url.pathname.match(/^\/v2\/labels\/shipment\/([^/]+)$/);
    if (labelFor && request.method === 'POST') {
      const shipment = shipments.find((row) => row.shipment_id === labelFor[1]);
      if (!shipment) return send(404, { errors: [{ message: 'Not found.' }] });
      shipment.shipment_status = 'label_purchased';
      const tracking = `MOCK${String(nextId).padStart(12, '0')}`;
      const now = new Date().toISOString();
      const label = {
        label_id: `se-label-${nextId++}`,
        status: 'completed',
        shipment_id: shipment.shipment_id,
        external_shipment_id: shipment.external_shipment_id,
        tracking_number: tracking,
        tracking_url: `https://tracking.example.test/${tracking}`,
        carrier_code: 'stamps_com',
        service_code: 'usps_ground_advantage',
        shipment_cost: { currency: 'usd', amount: 6.25 },
        ship_date: now,
        created_at: now,
        voided: false,
        is_return_label: false,
      };
      labels.push(label);
      return send(200, label);
    }

    if (url.pathname.startsWith('/v2/environment/webhooks')) {
      if (request.method === 'GET') return send(200, webhooks);
      if (request.method === 'DELETE') {
        const index = webhooks.findIndex((hook) => url.pathname.endsWith(`/${hook.webhook_id}`));
        if (index < 0) return send(404, { errors: [{ message: 'Not found.' }] });
        webhooks.splice(index, 1);
        return send(204);
      }
      const hook = { ...body, webhook_id: `se-webhook-${nextId++}` };
      webhooks.push(hook);
      return send(200, hook);
    }

    if (url.pathname.startsWith('/v2/inventory') && COLLECTIONS[url.pathname] && request.method === 'GET') {
      const [key, everything] = COLLECTIONS[url.pathname];
      const { from, size, skus } = url.searchParams.has('cursor')
        ? JSON.parse(url.searchParams.get('cursor'))
        : { from: 0, size: Number(url.searchParams.get('limit') ?? 50), skus: url.searchParams.getAll('sku').slice(0, 50) };
      const rows = skus.length ? everything.filter((row) => skus.includes(row.sku)) : everything;
      const cursor = encodeURIComponent(JSON.stringify({ from: from + size, size, skus }));
      const next = from + size < rows.length ? { href: `http://mock${url.pathname}?cursor=${cursor}` } : {};
      return send(200, { [key]: rows.slice(from, from + size), total: rows.length, links: { next } });
    }

    const collection = COLLECTIONS[url.pathname];
    if (collection && request.method === 'GET') return page(...collection);
    return send(404, { errors: [{ message: 'Not found.' }] });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.MOCK_SHIPSTATION_PORT ?? 4010);
  await startMockShipStation(port);
  console.log(`Mock ShipStation on http://127.0.0.1:${port} (key: ${MOCK_API_KEY})`);
}
