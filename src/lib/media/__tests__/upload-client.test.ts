/**
 * @jest-environment node
 */

/**
 * What the browser sends, and what it tells the merchant when the answer is bad. Canvas work needs a
 * real browser and is not covered here; `prepare` stands in for it.
 */
import { MAX_REQUEST_BYTES, MAX_SOURCE_BYTES, MAX_STORED_BYTES, PLATFORM_REQUEST_BYTES } from '../limits';
import { batchFiles, readUploadResponse, shrinkImage, uploadImages } from '../upload-client';

const file = (name: string, size: number, head = ''): File =>
  new File([head, new Uint8Array(size - head.length)], name);
const asIs = async (chosen: File): Promise<File> => chosen;
const stored = (name: string) => ({ id: name, url: `/api/media/${name}`, filename: name, alt_text: null });
const fetchMock = jest.fn<() => Promise<Response>>();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe('batching', () => {
  it('keeps every request, multipart framing included, under the host limit', async () => {
    const files = Array.from({ length: 23 }, (_, i) => file(`${'long-name-'.repeat(15)}${i}.jpg`, 900_000));
    const batches = batchFiles(files);
    expect(batches.flat()).toEqual(files);
    for (const batch of batches) {
      const body = new FormData();
      batch.forEach((f) => body.append('files', f));
      const { byteLength } = await new Response(body).arrayBuffer();
      expect(byteLength).toBeLessThanOrEqual(MAX_REQUEST_BYTES);
    }
    expect(MAX_REQUEST_BYTES).toBeLessThan(PLATFORM_REQUEST_BYTES);
  });

  it('sends no more files at once than the route accepts', () => {
    expect(batchFiles(Array.from({ length: 45 }, () => file('a.png', 10))).map((b) => b.length)).toEqual([20, 20, 5]);
  });
});

describe('answers that are not ours', () => {
  it('explains the host refusing a large request, instead of a JSON parse error', async () => {
    const refusal = new Response('Request Entity Too Large\n\nFUNCTION_PAYLOAD_TOO_LARGE\n', { status: 413 });
    await expect(readUploadResponse(refusal)).rejects.toThrow(/too large for the server/);
  });

  it.each([
    ['an HTML error page', new Response('<html>Bad gateway</html>', { status: 502 }), /error 502/],
    ['an empty body', new Response(null, { status: 500 }), /error 500/],
    ['JSON null', new Response('null', { status: 200 }), /error 200/],
    ['an expired session', new Response('', { status: 401 }), /Sign in again/],
    ['a reason from the route', Response.json({ error: 'Store not found' }, { status: 404 }), /^Store not found$/]
  ])('handles %s', async (_label, response, message) => {
    await expect(readUploadResponse(response)).rejects.toThrow(message);
  });
});

describe('uploadImages', () => {
  it('keeps what was stored when a later request fails, and names the rest', async () => {
    fetchMock
      .mockResolvedValueOnce(Response.json({ media: [stored('a')], failed: [] }, { status: 201 }))
      .mockResolvedValueOnce(new Response('Request Entity Too Large', { status: 413 }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { media, failed } = await uploadImages(['a', 'b', 'c'].map((n) => file(n, 3_000_000)), asIs);
    expect(media.map((m) => m.id)).toEqual(['a']);
    expect(failed).toEqual([
      { filename: 'b', reason: expect.stringContaining('too large') },
      { filename: 'c', reason: expect.stringContaining('Check your connection') }
    ]);
  });

  it('uploads the good files when one cannot be prepared', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ media: [stored('good')], failed: [] }, { status: 201 }));
    const { media, failed } = await uploadImages([file('huge.png', MAX_SOURCE_BYTES + 1), file('good', 10)]);
    expect(media).toHaveLength(1);
    expect(failed).toEqual([{ filename: 'huge.png', reason: 'It is 25.1 MB. The limit is 25 MB.' }]);
  });
});

describe('shrinkImage without decoding', () => {
  const GIF = 'GIF89a\x01\x01\x01\x01';

  it('leaves a still image or animation of exactly 1 MB untouched', async () => {
    for (const chosen of [file('a.png', MAX_STORED_BYTES), file('a.gif', MAX_STORED_BYTES, GIF)]) {
      expect(await shrinkImage(chosen)).toBe(chosen);
    }
  });

  it('refuses a large animation rather than flattening it', async () => {
    await expect(shrinkImage(file('a.gif', MAX_STORED_BYTES + 1, GIF))).rejects.toThrow(
      'It is 1.1 MB. Animated images are not compressed, so they must be 1 MB or smaller.'
    );
  });

  it('refuses a file that is not an image', async () => {
    await expect(shrinkImage(file('a.pdf', 1_500_000, '%PDF-1.7'))).rejects.toThrow(/not a JPEG/);
  });

  it('lets the server judge an image this browser cannot decode, if it fits in a request', async () => {
    global.createImageBitmap = async () => {
      throw new Error('unsupported');
    };
    const jpeg = Buffer.from('ffd8ffc0001108000a000a03', 'hex').toString('latin1');
    const make = (size: number) =>
      new File([Buffer.from(jpeg, 'latin1'), new Uint8Array(size)], 'a.jpg');
    const fits = make(3_000_000);
    expect(await shrinkImage(fits)).toBe(fits);
    await expect(shrinkImage(make(5_000_000))).rejects.toThrow(/could not open it/);
  });
});
