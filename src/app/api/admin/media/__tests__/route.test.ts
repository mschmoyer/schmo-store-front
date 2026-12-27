/**
 * @jest-environment node
 */

/**
 * `/api/admin/media`: limits on uploads that skipped the browser's checks, and a library that only
 * ever lists the signed-in shop's images. `tests/e2e/builder-controls.spec.js` proves the second
 * against a real database.
 */
jest.mock('../../../../../lib/auth/session', () => ({ requireAuth: jest.fn() }));
jest.mock('../../../../../lib/database/connection', () => {
  const query = jest.fn();
  return { db: { query, transaction: (work: (client: object) => unknown) => work({ query }) } };
});

import { randomBytes } from 'crypto';
import { NextRequest } from 'next/server';
import sharp from 'sharp';
import { requireAuth } from '@/lib/auth/session';
import { db } from '@/lib/database/connection';
import { MAX_STORED_BYTES } from '@/lib/media/limits';
import { GET, POST } from '../route';

const query = db.query as unknown as ReturnType<typeof jest.fn>;

/** Post files as a multipart body with the length a real client would declare. */
async function post(...files: [string, Buffer][]) {
  const form = new FormData();
  for (const [name, bytes] of files) form.append('files', new File([new Uint8Array(bytes)], name));
  const encoded = new Response(form);
  const body = await encoded.arrayBuffer();
  const response = await POST(
    new NextRequest('http://localhost:3000/api/admin/media', {
      method: 'POST',
      headers: {
        'content-type': encoded.headers.get('content-type')!,
        'content-length': String(body.byteLength)
      },
      body
    })
  );
  return { status: response.status, body: await response.json() };
}

describe('POST /api/admin/media', () => {
  beforeEach(() => {
    query.mockReset().mockResolvedValue({ rows: [{ id: 'm1', created: true, used: '0', known: false }] });
    (requireAuth as unknown as ReturnType<typeof jest.fn>).mockResolvedValue({ storeId: 's1', userId: 'u1' });
  });

  it('answers a request over the platform limit with readable JSON', async () => {
    const { status, body } = await post(['a.png', Buffer.alloc(2_300_000)], ['b.png', Buffer.alloc(2_300_000)]);
    expect(status).toBe(413);
    expect(body.error).toContain('4.5 MB');
    expect(query).not.toHaveBeenCalled();
  });

  it('compresses an image the browser did not, and records what was actually stored', async () => {
    const png = await sharp(randomBytes(1100 * 1100 * 3), { raw: { width: 1100, height: 1100, channels: 3 } })
      .blur(1)
      .png()
      .toBuffer();
    expect(png.length).toBeGreaterThan(MAX_STORED_BYTES);
    const { status } = await post(['direct.png', png]);
    expect(status).toBe(201);
    const [, , type, size, width, height, , bytes] = query.mock.calls.at(-1)![1];
    expect(type).toBe('image/webp');
    expect(size).toBe(bytes.length);
    expect(size).toBeLessThanOrEqual(MAX_STORED_BYTES);
    expect([width, height]).toEqual([1100, 1100]);
  }, 60_000);

  it('stores nothing when the only image cannot be made to fit, and says why', async () => {
    const noise = await sharp(randomBytes(1000 * 1100 * 4), { raw: { width: 1000, height: 1100, channels: 4 } })
      .png({ compressionLevel: 0, palette: false })
      .toBuffer();
    const { status, body } = await post(['static.png', noise]);
    expect(status).toBe(400);
    expect(body).toMatchObject({ success: false, stored: 0, max_bytes: 1_000_000 });
    expect(body.failed).toEqual([
      { filename: 'static.png', reason: expect.stringContaining('could not be brought down to 1 MB') }
    ]);
    expect(query).not.toHaveBeenCalled();
  }, 60_000);

  it('refuses an oversized animation by name and still stores the other file', async () => {
    const block = Buffer.concat([Buffer.from([255]), Buffer.alloc(255)]);
    const gif = Buffer.concat([
      Buffer.from('GIF89a\x08\x00\x08\x00\x00\x00\x00\x21\xf9', 'latin1'),
      ...Array.from({ length: Math.ceil(MAX_STORED_BYTES / 256) }, () => block),
      Buffer.from([0, 0x3b])
    ]);
    const still = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toBuffer();
    const { status, body } = await post(['spin.gif', gif], ['ok.png', still]);
    expect(status).toBe(201);
    expect(body.stored).toBe(1);
    expect(body.failed).toEqual([{ filename: 'spin.gif', reason: expect.stringContaining('Animated') }]);
  });
});

describe('GET /api/admin/media', () => {
  const get = (search = '') =>
    GET(new NextRequest(`http://localhost:3000/api/admin/media${search}`));
  const signIn = requireAuth as unknown as ReturnType<typeof jest.fn>;

  beforeEach(() => {
    signIn.mockReset().mockResolvedValue({ storeId: 's1', userId: 'u1' });
    query.mockReset().mockImplementation(async (sql: string) => ({
      rows: sql.includes('COUNT') ? [{ total: '1' }] : [{ id: 'm1', filename: 'a.png' }]
    }));
  });

  it('lists only the session’s store, whatever the request asks for', async () => {
    const body = await (await get('?store_id=s2&storeId=s2')).json();
    expect(body).toMatchObject({ success: true, total: 1, media: [{ url: '/api/media/m1' }] });
    expect(query).toHaveBeenCalledTimes(2);
    for (const [sql, params] of query.mock.calls) {
      expect(sql).toMatch(/WHERE store_id = \$1/);
      expect(params[0]).toBe('s1');
      expect(params).not.toContain('s2');
    }
  });

  it('never reads the image bytes', async () => {
    await get();
    for (const [sql] of query.mock.calls) expect(sql).not.toMatch(/\bbytes\b|\*\s+FROM/);
  });

  it('asks the database for nothing without a session, or without a store', async () => {
    signIn.mockRejectedValueOnce(new Error('Authentication required'));
    expect((await get()).status).toBeGreaterThanOrEqual(400);
    signIn.mockResolvedValueOnce({ storeId: null, userId: 'u1' });
    expect((await get()).status).toBe(404);
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    ['', 50, 0],
    ['?limit=1000&offset=-5', 100, 0],
    ['?limit=0', 1, 0],
    ['?limit=2.9&offset=7.5', 2, 7],
    ['?limit=x&offset=Infinity', 50, Number.MAX_SAFE_INTEGER]
  ])('pages with whole numbers in range: %s', async (search, limit, offset) => {
    await get(search);
    expect(query.mock.calls[0][1]).toEqual(['s1', limit, offset]);
  });
});
