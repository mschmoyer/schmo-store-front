/**
 * @jest-environment node
 */

/**
 * `/api/cron/sync` once only queued work that nothing ran, and reported success. So: it runs the
 * queue, after filling it, and says how that went.
 */
jest.mock('../../_lib/sync-job', () => ({ runSyncJob: jest.fn() }));
jest.mock('../../../../../lib/services/jobQueueService', () => ({ jobQueueService: { processJobs: jest.fn() } }));

import { jobQueueService } from '@/lib/services/jobQueueService';
import { runSyncJob } from '../../_lib/sync-job';
import { GET } from '../route';
import vercel from '../../../../../../vercel.json';

const schedule = runSyncJob as unknown as ReturnType<typeof jest.fn>;
const run = jobQueueService.processJobs as unknown as ReturnType<typeof jest.fn>;
const request = (authorization?: string): Request =>
  new Request('http://localhost:3000/api/cron/sync', { headers: authorization ? { authorization } : {} });

describe('/api/cron/sync', () => {
  const secret = process.env.CRON_SECRET;
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.CRON_SECRET = 'test-cron-secret';
    schedule.mockResolvedValue({ storesFailed: 0, jobsEnqueued: 4 });
    run.mockResolvedValue({ completed: 4, failed: 0, budgetExhausted: false });
  });
  afterAll(() => {
    process.env.CRON_SECRET = secret;
  });

  it('is on the daily schedule', () => {
    expect(vercel.crons.map((cron) => cron.path)).toContain('/api/cron/sync');
  });

  it('does nothing without the cron secret', async () => {
    expect((await GET(request('Bearer wrong'))).status).toBe(401);
    expect(schedule).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('runs what it queued, and reports it', async () => {
    const response = await GET(request('Bearer test-cron-secret'));
    expect(await response.json()).toMatchObject({ success: true, jobs: { completed: 4, failed: 0 } });
    expect(schedule.mock.invocationCallOrder[0]).toBeLessThan(run.mock.invocationCallOrder[0]);
  });

  it('answers 500 when the queue cannot be read', async () => {
    run.mockRejectedValue(new Error('connection terminated'));
    expect((await GET(request('Bearer test-cron-secret'))).status).toBe(500);
  });
});
