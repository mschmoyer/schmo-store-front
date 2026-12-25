/**
 * @jest-environment node
 */

/** Whether the admin shell is told about connecting assistants, through a real session and Postgres. */

import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

jest.mock('../../../../../../lib/platform/flags', () => ({ isFlagOn: jest.fn() }));

import { sessionCookieName, setSessionCookie } from '@/lib/auth/session-cookie';
import { mcpResource } from '@/lib/auth/oauth/plugins';
import { db, getPool } from '@/lib/database/connection';
import { isFlagOn } from '@/lib/platform/flags';
import { GET } from '../route';

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const ORIGIN = 'https://staging.example.test';
const people: string[] = [];
const saved = { origin: process.env.NEXT_PUBLIC_APP_URL, secret: process.env.JWT_SECRET };

/** Set the two switches. Mocked, because the real ones are one shared row. */
const switches = (on: { everyone?: boolean; operators?: boolean }) =>
  jest.mocked(isFlagOn).mockImplementation(async (key) =>
    Boolean(key === 'mcp_everyone' ? on.everyone : on.operators)
  );

/** What the admin shell receives for a newly signed-in person. */
async function verified(isAdmin: boolean): Promise<{ status: number; user: Record<string, unknown> }> {
  const token = randomUUID();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name, is_admin) VALUES ($1, 'V', 'T', $2) RETURNING id`,
    [`verify-${token}@example.test`, isAdmin]
  );
  people.push(rows[0].id);
  await db.query(`INSERT INTO auth_sessions (user_id, token, expires_at) VALUES ($1, $2, now() + interval '1 day')`, [
    rows[0].id,
    token,
  ]);
  const signed = setSessionCookie(NextResponse.json({}), token).cookies.get(sessionCookieName())?.value ?? '';
  const response = await GET(
    new NextRequest(`${ORIGIN}/api/admin/auth/verify`, {
      headers: { cookie: `${sessionCookieName()}=${encodeURIComponent(signed)}` },
    })
  );
  return { status: response.status, user: (await response.json()).data?.user };
}

(isLocal ? describe : describe.skip)('GET /api/admin/auth/verify, for assistants', () => {
  beforeAll(() => {
    process.env.NEXT_PUBLIC_APP_URL = ORIGIN;
    process.env.JWT_SECRET = randomUUID() + randomUUID();
  });

  afterAll(async () => {
    process.env.NEXT_PUBLIC_APP_URL = saved.origin;
    process.env.JWT_SECRET = saved.secret;
    await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [people]);
    await getPool().end();
  });

  it('gives a merchant this copy’s own address, the one tokens are bound to', async () => {
    switches({ everyone: true });
    const { user } = await verified(false);
    expect(user.mcpAddress).toBe(`${ORIGIN}/mcp`);
    expect(user.mcpAddress).toBe(mcpResource());
  });

  it('tells operators alone while only they may connect', async () => {
    switches({ operators: true });
    expect((await verified(true)).user.mcpAddress).toBe(`${ORIGIN}/mcp`);
    expect((await verified(false)).user.mcpAddress).toBeNull();
  });

  it('tells nobody while it is off', async () => {
    switches({});
    expect((await verified(true)).user.mcpAddress).toBeNull();
  });

  it('still signs the merchant in when the switches cannot be read', async () => {
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.mocked(isFlagOn).mockRejectedValue(new Error('relation "platform_flags" is locked'));
    const { status, user } = await verified(false);
    expect(status).toBe(200);
    expect(user).toMatchObject({ firstName: 'V', mcpAddress: null });
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
