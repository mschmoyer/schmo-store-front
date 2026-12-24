/**
 * @jest-environment node
 */

import { USER_AGENT } from '@/lib/net/public-fetch';

import { cardVersion, type CardContent } from '../content';
import { renderCard } from '../render';
import { serveCard } from '../serve';

jest.mock('../render', () => ({ renderCard: jest.fn() }));

const draw = jest.mocked(renderCard);
const CONTENT = { headline: 'Schmo Store' } as CardContent;
const ADDRESS = 'https://shop.test/store/schmo-store/social-image';
const CURRENT = `${ADDRESS}?v=${cardVersion(CONTENT)}`;

beforeEach(() => {
  draw.mockReset();
  draw.mockResolvedValue({ bytes: Buffer.from('jpeg'), contentType: 'image/jpeg', complete: true });
});

it('serves the current address, cached for a long time', async () => {
  const response = await serveCard(new Request(CURRENT), CONTENT);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/jpeg');
  expect(response.headers.get('cache-control')).toContain('s-maxage=2592000');
});

it('does not keep a card that is missing a picture', async () => {
  draw.mockResolvedValue({ bytes: Buffer.from('jpeg'), contentType: 'image/jpeg', complete: false });
  const response = await serveCard(new Request(CURRENT), CONTENT);
  expect(response.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=300');
});

it.each([ADDRESS, `${ADDRESS}?v=old`, `${CURRENT}&bust=1`])('sends %s to the current address without drawing', async (url) => {
  const response = await serveCard(new Request(url), CONTENT);
  expect(response.status).toBe(307);
  expect(new URL(response.headers.get('location') ?? '', url).href).toBe(CURRENT);
  expect(draw).not.toHaveBeenCalled();
});

it('has nothing for a store that is not public, or for our own image fetcher', async () => {
  const ours = new Request(CURRENT, { headers: { 'user-agent': USER_AGENT } });
  expect((await serveCard(new Request(CURRENT), null)).status).toBe(404);
  expect((await serveCard(ours, CONTENT)).status).toBe(404);
  expect(draw).not.toHaveBeenCalled();
});
