/**
 * @jest-environment node
 */

/** Who finds the docs, through real sessions and Postgres. The switches are mocked: they are one shared row. */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';

const mockHeaders = { current: new Headers() };
// `jest.setup.js` replaces this one for screens, without `notFound` or `redirect`.
jest.mock('next/navigation', () => jest.requireActual('next/navigation'));
jest.mock('next/headers', () => ({ headers: async () => mockHeaders.current }));
jest.mock('../../../lib/platform/flags', () => ({ isFlagOn: jest.fn() }));

import docsIndex from '@/app/docs/page';
import { GET as llms } from '@/app/llms.txt/route';
import sitemap from '@/app/sitemap';
import { sessionCookieName, setSessionCookie } from '@/lib/auth/session-cookie';
import { db, getPool } from '@/lib/database/connection';
import { isFlagOn } from '@/lib/platform/flags';
import { docsArePublic } from '../access';
import { docsMetadata } from '../metadata';
import { DOCS_PAGES } from '../pages';

const isLocal = /@?(localhost|127\.0\.0\.1)[:/]/.test(process.env.DATABASE_URL ?? '');
const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';
const people: string[] = [];
const savedSecret = process.env.JWT_SECRET;

const SWITCHES = { off: [], operators: ['mcp_operators'], everyone: ['mcp_everyone'] } as const;

const setSwitch = (access: keyof typeof SWITCHES) =>
  jest.mocked(isFlagOn).mockImplementation(async (key) => (SWITCHES[access] as readonly string[]).includes(key));

/** Make the next request come from a new person, or from nobody. */
async function visitAs(who: 'nobody' | 'merchant' | 'operator'): Promise<void> {
  mockHeaders.current = new Headers();
  if (who === 'nobody') return;
  const token = randomUUID();
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO users (email, first_name, last_name, is_admin) VALUES ($1, 'D', 'T', $2) RETURNING id`,
    [`docs-${token}@example.test`, who === 'operator']
  );
  people.push(rows[0].id);
  await db.query(`INSERT INTO auth_sessions (user_id, token, expires_at) VALUES ($1, $2, now() + interval '1 day')`, [
    rows[0].id,
    token,
  ]);
  const signed = setSessionCookie(NextResponse.json({}), token).cookies.get(sessionCookieName())?.value ?? '';
  mockHeaders.current = new Headers({ cookie: `${sessionCookieName()}=${encodeURIComponent(signed)}` });
}

const page = (slug: string) => import(`../../../app/docs/${slug}/page`);
const markdown = (slug: string) => import(`../../../app/docs/${slug}.md/route`);

/** Every way to read one docs page. */
const ways = (slug: string): (() => Promise<unknown>)[] => [
  async () => (await page(slug)).default({ searchParams: Promise.resolve({}) }),
  async () => (await page(slug)).generateMetadata(),
  async () => (await markdown(slug)).GET(),
];

(isLocal ? describe : describe.skip)('who may read the docs', () => {
  beforeAll(() => {
    process.env.JWT_SECRET = randomUUID() + randomUUID();
  });

  afterAll(async () => {
    process.env.JWT_SECRET = savedSecret;
    await db.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [people]);
    await getPool().end();
  });

  it.each([
    ['off', 'operator', false],
    ['off', 'nobody', false],
    ['operators', 'operator', true],
    ['operators', 'merchant', false],
    ['operators', 'nobody', false],
    ['everyone', 'nobody', true],
  ] as const)('with the switch at “%s”, %s: %s', async (access, who, may) => {
    setSwitch(access);
    await visitAs(who);
    for (const { slug } of DOCS_PAGES) {
      for (const read of ways(slug)) {
        if (may) await expect(read()).resolves.toBeDefined();
        else await expect(read()).rejects.toThrow(NOT_FOUND);
      }
    }
    // `/docs` goes on to the first page, or is missing like the rest.
    await expect(docsIndex()).rejects.toThrow(may ? 'NEXT_REDIRECT' : NOT_FOUND);
  });

  it('never lets a page be stored, so switching off takes it away at once', async () => {
    setSwitch('everyone');
    await visitAs('nobody');
    for (const { slug } of DOCS_PAGES) {
      expect((await page(slug)).dynamic).toBe('force-dynamic');
      const { GET, dynamic } = await markdown(slug);
      expect(dynamic).toBe('force-dynamic');
      expect((await GET()).headers.get('Cache-Control')).toContain('no-store');
    }
  });

  it.each([
    ['off', false],
    // One copy of these is served to everybody, so an operator trying it early must not put it there.
    ['operators', false],
    ['everyone', true],
  ] as const)('with the switch at “%s”, shared pages mention the docs: %s', async (access, may) => {
    setSwitch(access);
    await visitAs('operator');
    expect(await docsArePublic()).toBe(may);
    expect((await sitemap()).some(({ url }) => url.includes('/docs/'))).toBe(may);
    if (may) expect(await (await llms()).text()).toContain('/docs/connect.md');
    else await expect(llms()).rejects.toThrow(NOT_FOUND);
  });

  it('builds the shared pages without a link when the switch cannot be read', async () => {
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    jest.mocked(isFlagOn).mockRejectedValue(new Error('no database here'));
    expect(await docsArePublic()).toBe(false);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });

  it('points search engines at the page and assistants at its Markdown', async () => {
    setSwitch('everyone');
    expect((await docsMetadata('security')).alternates).toEqual({
      canonical: expect.stringMatching(/\/docs\/security$/),
      types: { 'text/markdown': expect.stringMatching(/\/docs\/security\.md$/) },
    });
  });
});
