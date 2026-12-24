/**
 * @jest-environment node
 */

/**
 * `/api/cron/media-sweep`'s HTTP contract. It deletes data, so the check that matters most is that
 * nothing runs without the cron secret. The sweep itself is tested in `lib/media`.
 */
jest.mock('../../../../../lib/media/cleanup', () => ({ sweepUnusedMedia: jest.fn() }));

import { sweepUnusedMedia } from '@/lib/media/cleanup';
import { GET, POST } from '../route';

const sweep = sweepUnusedMedia as unknown as ReturnType<typeof jest.fn>;
const request = (authorization?: string): Request =>
  new Request('http://localhost:3000/api/cron/media-sweep', {
    headers: authorization ? { authorization } : {}
  });

describe('/api/cron/media-sweep', () => {
  const secret = process.env.CRON_SECRET;
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CRON_SECRET = 'test-cron-secret';
  });
  afterAll(() => {
    process.env.CRON_SECRET = secret;
  });

  it.each([['no token', undefined], ['a wrong token', 'Bearer wrong']])(
    'sweeps nothing given %s',
    async (_label, authorization) => {
      expect((await GET(request(authorization))).status).toBe(401);
      expect((await POST(request(authorization))).status).toBe(401);
      expect(sweep).not.toHaveBeenCalled();
    }
  );

  it('reports the real counts, zeros included', async () => {
    const summary = { graceDays: 7, marked: 0, restored: 0, deleted: 0, freedBytes: 0, timestamp: 't' };
    sweep.mockResolvedValue(summary);
    const response = await GET(request('Bearer test-cron-secret'));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, summary });
  });

  it('answers 500 when the sweep fails', async () => {
    sweep.mockRejectedValue(new Error('connection terminated'));
    const response = await GET(request('Bearer test-cron-secret'));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ success: false });
  });
});
