const { test, expect } = require('@playwright/test');
const { randomBytes, randomUUID } = require('crypto');
const { Client, StreamableHTTPClientTransport, UnauthorizedError } = require('@modelcontextprotocol/client');
const { Pool } = require('pg');
const { databaseUrl } = require('../fixtures/database');
const { MCP, pretendAssistant } = require('../fixtures/mcp-client');
const { ORIGIN } = require('../fixtures/sign-in');

/**
 * An assistant from its first refused request to its first change, using the client library real ones are
 * built on: it finds sign-in, trades codes, refreshes and asks for more permission by itself. Nothing but the
 * address of the server is given to it.
 *
 * The consent page has its own spec. This one is about the parts fitting together.
 */

test.setTimeout(180_000);

const db = new Pool({ connectionString: databaseUrl() });
const tag = randomUUID().slice(0, 13);
const email = `connect-${tag}@example.com`;
const ORDER = `C-${tag}`;
const PRODUCT = `Linen tote ${tag}`;
let app;

test.beforeAll(async () => {
  await db.query(
    `INSERT INTO platform_flags (key, enabled) VALUES ('mcp_everyone', TRUE)
     ON CONFLICT (key) DO UPDATE SET enabled = TRUE`
  );
  const { rows } = await db.query(
    `WITH person AS (
       INSERT INTO users (email, first_name, last_name, email_verified) VALUES ($1, 'Connie', 'Connect', TRUE) RETURNING id
     )
     INSERT INTO stores (owner_id, store_name, store_slug, currency) SELECT id, 'Connect Goods', $2, 'USD' FROM person RETURNING id`,
    [email, `connect-${tag}`]
  );
  await db.query(
    `INSERT INTO orders (store_id, order_number, customer_email, customer_first_name, customer_last_name,
       shipping_first_name, shipping_last_name, shipping_address_line1, shipping_city, shipping_state, shipping_postal_code,
       billing_first_name, billing_last_name, billing_address_line1, billing_city, billing_state, billing_postal_code,
       subtotal, total_amount, payment_method, payment_status, status)
     VALUES ($1, $2, $3, 'Sam', 'Shopper', 'Sam', 'Shopper', '1 Main St', 'Austin', 'TX', '78701',
       'Sam', 'Shopper', '1 Main St', 'Austin', 'TX', '78701', 28, 28, 'card', 'paid', 'processing')`,
    [rows[0].id, ORDER, `shopper-${tag}@example.com`]
  );
  app = await pretendAssistant(db, { name: 'Connecting Assistant' });
});

test.afterAll(async () => {
  await app?.remove();
  const mine = 'store_id IN (SELECT s.id FROM stores s JOIN users u ON u.id = s.owner_id WHERE u.email = $1)';
  for (const table of ['job_queue', 'orders', 'products']) await db.query(`DELETE FROM ${table} WHERE ${mine}`, [email]);
  await db.query('DELETE FROM stores WHERE owner_id = (SELECT id FROM users WHERE email = $1)', [email]);
  await db.query('DELETE FROM users WHERE email = $1', [email]);
  await db.end();
});

/** What an assistant keeps between requests. The browser part is left to the test. */
class Keychain {
  constructor({ clientId, name, redirectUri }) {
    this.clientMetadataUrl = clientId;
    this.redirectUrl = redirectUri;
    this.clientMetadata = {
      client_name: name,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      // Without this the library never asks to stay signed in.
      grant_types: ['authorization_code', 'refresh_token'],
    };
  }
  clientInformation() { return this.client; }
  saveClientInformation(client) { this.client = client; }
  discoveryState() { return this.discovery; }
  saveDiscoveryState(discovery) { this.discovery = discovery; }
  state() { return (this.lastState = randomBytes(8).toString('hex')); }
  tokens() { return this.saved; }
  saveTokens(tokens) { this.saved = tokens; }
  codeVerifier() { return this.verifier; }
  saveCodeVerifier(verifier) { this.verifier = verifier; }
  /** Where a real assistant would open the browser. */
  redirectToAuthorization(url) { this.browseTo = url; }
}

/** Approve what the page asks and hand the answer back to the assistant. */
async function approve(page, keychain, transport) {
  await page.getByRole('button', { name: 'Connect' }).click();
  await page.waitForURL(`${app.redirectUri}?**`);
  const { searchParams } = new URL(page.url());
  expect(searchParams.get('state')).toBe(keychain.lastState);
  await transport.finishAuth(searchParams);
}

for (const [protocol, mode] of [['2026-07-28', { pin: '2026-07-28' }], ['the older handshake', 'legacy']]) {
  test(`an assistant speaking ${protocol} connects, reads, stays signed in, and has to ask before it writes`, async ({ page }) => {
    const keychain = new Keychain(app);
    const statuses = [];
    const open = () => {
      const transport = new StreamableHTTPClientTransport(new URL(MCP), {
        authProvider: keychain,
        fetch: async (url, init) => {
          const response = await fetch(url, init);
          statuses.push(`${new URL(url).pathname} ${response.status}`);
          return response;
        },
      });
      const client = new Client({ name: 'connect-spec', version: '1' }, { versionNegotiation: { mode } });
      return { client, transport, opened: client.connect(transport) };
    };

    // It knows only the address. A 401 sends it to discovery, and discovery to our sign-in.
    const first = open();
    await expect(first.opened).rejects.toThrow(UnauthorizedError);
    expect(statuses[0]).toBe('/mcp 401');
    expect(statuses).toContain('/.well-known/oauth-protected-resource/mcp 200');
    expect(statuses).toContain('/.well-known/oauth-authorization-server/api/auth 200');
    expect(keychain.browseTo.origin + keychain.browseTo.pathname).toBe(`${ORIGIN}/api/auth/oauth2/authorize`);
    expect(keychain.browseTo.searchParams.get('client_id')).toBe(app.clientId);
    expect(keychain.browseTo.searchParams.get('resource')).toBe(MCP);

    await page.goto(keychain.browseTo.href);
    await expect(page).toHaveURL(/\/login\?next=/);
    const signedIn = await page.request.post(`${ORIGIN}/api/auth/dev-login`, {
      headers: { Origin: ORIGIN },
      data: { email, mfa: true, next: new URL(page.url()).searchParams.get('next') },
    });
    await page.goto(ORIGIN + (await signedIn.json()).url);
    // Nothing that changes a store is asked for the first time.
    await expect(page.getByRole('checkbox', { name: 'See orders, and mark them as reviewed' })).toBeChecked();
    await expect(page.getByRole('checkbox', { name: 'Add draft products' })).toHaveCount(0);
    await approve(page, keychain, first.transport);

    // Connected. Every tool is offered, and one answers from this merchant's store.
    const { client, transport, opened } = open();
    await opened;
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual(expect.arrayContaining(['list_orders', 'create_product']));
    const listed = await client.callTool({ name: 'list_orders', arguments: {} });
    expect(listed.isError).toBeFalsy();
    expect(listed.structuredContent.store).toBe('Connect Goods');
    expect(JSON.stringify(listed.structuredContent)).toContain(ORDER);

    // Its access token stops working, as it does after ten minutes. It gets another without the merchant.
    const { refresh_token: used } = keychain.saved;
    expect(used).toBeTruthy();
    keychain.saved = { ...keychain.saved, access_token: `${keychain.saved.access_token.slice(0, -8)}AAAAAAAA` };
    statuses.length = 0;
    expect((await client.callTool({ name: 'list_orders', arguments: {} })).isError).toBeFalsy();
    expect(statuses).toEqual(expect.arrayContaining(['/mcp 401', '/api/auth/oauth2/token 200', '/mcp 200']));
    expect(keychain.saved.refresh_token).not.toBe(used);

    // A change is refused and nothing is made. The refusal tells the assistant what to ask for.
    const tote = { name: 'create_product', arguments: { name: PRODUCT, price_cents: 2800 } };
    const made = async () => (await db.query('SELECT status FROM products WHERE name = $1', [PRODUCT])).rows;
    const before = (await made()).length;
    statuses.length = 0;
    await expect(client.callTool(tote)).rejects.toThrow(UnauthorizedError);
    expect(statuses[0]).toBe('/mcp 403');
    expect(await made()).toHaveLength(before);
    expect(keychain.browseTo.searchParams.get('scope').split(' ')).toEqual(
      expect.arrayContaining(['products:write', 'orders:read', 'products:read', 'reports:read'])
    );

    // The merchant sees which permission this is about, switched on, and keeps the rest.
    await page.goto(keychain.browseTo.href);
    await expect(page.getByRole('checkbox', { name: /Add draft products/ })).toBeChecked();
    await expect(page.getByRole('main')).toContainText('Just asked for');
    await approve(page, keychain, transport);

    const added = await client.callTool(tote);
    expect(added.isError, JSON.stringify(added.content)).toBeFalsy();
    const after = await made();
    expect(after).toHaveLength(before + 1);
    expect(after.every(({ status }) => status === 'draft')).toBe(true);
    expect((await client.callTool({ name: 'list_orders', arguments: {} })).isError).toBeFalsy();

    // All of it was written down for the merchant.
    const { rows: log } = await db.query(
      `SELECT DISTINCT t.tool, t.outcome FROM mcp_tool_calls t JOIN mcp_connections c ON c.id = t.connection_id
        WHERE c.client_id = $1 ORDER BY 1, 2`,
      [app.clientId]
    );
    expect(log).toEqual([
      { tool: 'create_product', outcome: 'ok' },
      { tool: 'create_product', outcome: 'refused' },
      { tool: 'list_orders', outcome: 'ok' },
    ]);
    await client.close();
    // The next protocol has to start from nothing too.
    await db.query('DELETE FROM mcp_connections WHERE client_id = $1', [app.clientId]);
  });
}
