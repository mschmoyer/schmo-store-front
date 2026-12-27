const crypto = require('crypto');
const http = require('http');
const { ORIGIN } = require('./sign-in');

/** The address of the MCP server, and the audience of every token. */
const MCP = `${ORIGIN}/mcp`;

/**
 * A pretend assistant that runs on this computer, as Claude Code does.
 *
 * The server normally fetches an app's document from its site. Here the row that fetch would have written is
 * put in the database instead, without `clientDiscoveryId`: the library uses such a row as it stands. So
 * nothing in production code knows about tests.
 *
 * @param {import('pg').Pool} db - The dev server's database.
 * @param {{ name?: string }} [options] - What the app calls itself.
 * @returns {Promise<object>} The app: `connect`, `exchange`, `refresh`, `revoke`, `call` and `remove`.
 */
async function pretendAssistant(db, { name = 'Pretend Assistant' } = {}) {
  const host = `${crypto.randomBytes(4).toString('hex')}.assistant.example`;
  const clientId = `https://${host}/client.json`;

  // Reading any discovery document starts the library, which writes the resource row the link needs.
  await fetch(`${ORIGIN}/.well-known/oauth-authorization-server/api/auth`);
  const server = http.createServer((_request, response) => response.end('Back in the assistant'));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
  await db.query(
    `INSERT INTO "oauthClient" ("clientId", name, "redirectUris", "tokenEndpointAuthMethod", "applicationType",
       "grantTypes", "responseTypes", "requirePKCE", "createdAt", "updatedAt")
     VALUES ($1, $2, $3, 'none', 'native', '["authorization_code","refresh_token"]', '["code"]', true, now(), now())`,
    [clientId, name, JSON.stringify([redirectUri])]
  );
  await db.query(
    `INSERT INTO "oauthClientResource" ("clientId", "resourceId", "createdAt") VALUES ($1, $2, now())`,
    [clientId, MCP]
  );

  const token = async (form) => {
    const response = await fetch(`${ORIGIN}/api/auth/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, resource: MCP, ...form }),
    });
    return { status: response.status, ...(await response.json()) };
  };

  return {
    clientId,
    host,
    name,
    redirectUri,

    /**
     * Where to send the merchant's browser.
     *
     * @param {string[]} scopes - Permissions to ask for.
     * @returns {{ url: string, verifier: string, state: string }} The address, and what `exchange` needs.
     */
    connect(scopes) {
      const verifier = crypto.randomBytes(32).toString('base64url');
      const state = crypto.randomBytes(8).toString('hex');
      const query = new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: ['offline_access', ...scopes].join(' '),
        state,
        code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        resource: MCP,
      });
      return { url: `${ORIGIN}/api/auth/oauth2/authorize?${query}`, verifier, state };
    },

    /** Trade the address the browser came back to for tokens. */
    exchange: (returnedTo, verifier) =>
      token({
        grant_type: 'authorization_code',
        code: new URL(returnedTo).searchParams.get('code') ?? '',
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }),

    /** Trade a refresh token for new tokens. */
    refresh: (refreshToken) => token({ grant_type: 'refresh_token', refresh_token: refreshToken }),

    /** Hand a refresh token back. Claude Code does this before it asks for another permission. */
    revoke: (refreshToken) =>
      fetch(`${ORIGIN}/api/auth/oauth2/revoke`, {
        method: 'POST',
        body: new URLSearchParams({ client_id: clientId, token: refreshToken, token_type_hint: 'refresh_token' }),
      }),

    /** Make one MCP request, in the style every client speaks. */
    async call(accessToken, method, params = {}) {
      const response = await fetch(MCP, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      const text = await response.text();
      const event = text.split('\n').find((line) => line.startsWith('data: {'));
      const body = JSON.parse(event ? event.slice('data: '.length) : text || 'null');
      return { status: response.status, headers: response.headers, body };
    },

    /** Take the app back out, with everything that hangs off it. */
    async remove() {
      server.close();
      await db.query('DELETE FROM mcp_connections WHERE client_id = $1', [clientId]);
      await db.query('DELETE FROM "oauthClient" WHERE "clientId" = $1', [clientId]);
    },
  };
}

module.exports = { MCP, pretendAssistant };
