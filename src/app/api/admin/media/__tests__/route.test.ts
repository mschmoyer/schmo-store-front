/**
 * @jest-environment node
 */

/**
 * `POST /api/admin/media` enforcing its limits on callers that skipped the browser's checks.
 */
jest.mock('../../../../../lib/auth/session', () => ({ requireAuth: jest.fn() }));
jest.mock('../../../../../lib/database/connection', () => ({ db: { query: jest.fn() } }));

import { randomBytes } from 'crypto';
import { NextRequest } from 'next/server';
import sharp from 'sharp';
import { requireAuth } from '@/lib/auth/session';
import { db } from '@/lib/database/connection';
import { MAX_STORED_BYTES } from '@/lib/media/limits';
import { POST } from '../route';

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
    query.mockReset().mockResolvedValue({ rows: [{ id: 'm1', created: true }] });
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
    const [, , type, size, width, height, , bytes] = query.mock.calls[0][1];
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
    const gif = Buffer.concat([Buffer.from('GIF89a\x08\x00\x08\x00', 'latin1'), Buffer.alloc(MAX_STORED_BYTES)]);
    const still = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toBuffer();
    const { status, body } = await post(['spin.gif', gif], ['ok.png', still]);
    expect(status).toBe(201);
    expect(body.stored).toBe(1);
    expect(body.failed).toEqual([{ filename: 'spin.gif', reason: expect.stringContaining('Animated') }]);
  });
});
