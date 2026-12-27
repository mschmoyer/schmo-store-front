/**
 * @jest-environment node
 */

/**
 * The server's compression pass, run on real images with the real encoder. Noise is used wherever a
 * file has to be large, because it is what compresses worst.
 */
import { randomBytes } from 'crypto';
import sharp from 'sharp';
import { isAnimated, probeImage } from '../image';
import { MAX_STORED_BYTES, formatSize } from '../limits';
import { iconPng, optimizeImage } from '../optimize';

/** A picture with photographic detail: noise, softened so that it is not incompressible. */
const picture = (width: number, height: number, channels: 3 | 4 = 3) =>
  sharp(randomBytes(width * height * channels), { raw: { width, height, channels } }).blur(1.2);

/** Grow a file to a size with something that is kept, since anything after the picture ends is not. */
function pad(bytes: Buffer, size: number): Buffer {
  const { format } = probeImage(bytes)!;
  const room = size - bytes.length;
  if (format === 'image/png') {
    return Buffer.concat([bytes.subarray(0, 33), chunk('iCCP', Buffer.alloc(room - 12)), bytes.subarray(33)]);
  }
  if (format === 'image/webp') {
    const header = Buffer.alloc(8);
    header.write('ICCP');
    header.writeUInt32LE(room - 8, 4);
    const grown = Buffer.concat([bytes, header, Buffer.alloc(room - 8)]);
    grown.writeUInt32LE(grown.length - 8, 4);
    return grown;
  }
  if (format === 'image/gif') {
    // Sub-blocks of a graphic control extension: 0x21 0xf9, lengths and data, a zero.
    const blocks: Buffer[] = [Buffer.from([0x21, 0xf9])];
    for (let left = room - 3; left > 0; ) {
      const take = Math.min(left, 256) - (left === 257 ? 1 : 0);
      blocks.push(Buffer.from([take - 1]), Buffer.alloc(take - 1, 1));
      left -= take;
    }
    blocks.push(Buffer.from([0]));
    return Buffer.concat([bytes.subarray(0, -1), ...blocks, bytes.subarray(-1)]);
  }
  // Colour profile segments.
  const segments: Buffer[] = [];
  for (let left = room; left > 0; ) {
    const take = left > 65_537 && left - 65_537 < 4 ? 60_000 : Math.min(left, 65_537);
    const segment = Buffer.alloc(take);
    segment.write('ICC_PROFILE\0', 4, 'latin1');
    segment.writeUInt16BE(0xffe2, 0);
    segment.writeUInt16BE(take - 2, 2);
    segments.push(segment);
    left -= take;
  }
  return Buffer.concat([bytes.subarray(0, 2), ...segments, bytes.subarray(2)]);
}

/** A PNG chunk; nothing under test checks the CRC. */
function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]);
}

/** Two-frame animations in each format that has them. */
async function animations(): Promise<Record<string, Buffer>> {
  const square = (background: string) =>
    sharp({ create: { width: 8, height: 8, channels: 3, background } }).png().toBuffer();
  const png = await square('red');
  const frames = sharp([png, await square('blue')], { join: { animated: true } });
  const afterHeader = 8 + 25;
  return {
    GIF: await frames.clone().gif().toBuffer(),
    WebP: await frames.clone().webp().toBuffer(),
    APNG: Buffer.concat([png.subarray(0, afterHeader), chunk('acTL', Buffer.alloc(8)), png.subarray(afterHeader)])
  };
}

describe('optimizeImage', () => {
  it('stores an image of exactly 1 MB as uploaded, and compresses one a byte larger', async () => {
    expect(MAX_STORED_BYTES).toBe(1_000_000);
    const jpeg = await picture(300, 200).jpeg().toBuffer();
    const atLimit = pad(jpeg, MAX_STORED_BYTES);
    expect((await optimizeImage(atLimit, 'a.jpg')).equals(atLimit)).toBe(true);
    const over = await optimizeImage(pad(jpeg, MAX_STORED_BYTES + 1), 'a.jpg');
    expect(over.length).toBeLessThanOrEqual(MAX_STORED_BYTES);
    expect(probeImage(over)).toMatchObject({ format: 'image/webp', width: 300, height: 200 });
  });

  it('refuses a still image that would have to be spoiled to fit, and says so', async () => {
    /* Raw noise is the worst case there is; no photograph comes close. */
    const noise = await sharp(randomBytes(1300 * 1300 * 4), { raw: { width: 1300, height: 1300, channels: 4 } })
      .png()
      .toBuffer();
    await expect(optimizeImage(noise, 'static.png')).rejects.toMatchObject({
      status: 413,
      message: expect.stringMatching(/^static\.png could not be brought down to 1 MB without visibly spoiling it/)
    });
  }, 60_000);

  it('never describes a file over a limit as being at it', () => {
    expect([1_000_000, 1_000_001, 25_000_000, 25_000_001, 999, 1_500].map(formatSize)).toEqual([
      '1 MB', '1.1 MB', '25 MB', '25.1 MB', '999 bytes', '2 KB'
    ]);
  });

  it('brings a large PNG within the limit and keeps its shape', async () => {
    const large = await picture(2800, 1400).png().toBuffer();
    expect(large.length).toBeGreaterThan(4_000_000);
    const result = await optimizeImage(large, 'mockup.png');
    expect(result.length).toBeLessThanOrEqual(MAX_STORED_BYTES);
    const { format, width, height } = probeImage(result)!;
    expect(format).toBe('image/webp');
    expect(width / height).toBeCloseTo(2, 2);
    expect(width).toBeGreaterThanOrEqual(1200);
  }, 60_000);

  it('keeps transparency', async () => {
    /* A cut-out: photographic detail with a soft-edged hole through it. */
    const hole = Buffer.from('<svg width="1400" height="1400"><circle cx="700" cy="700" r="400"/></svg>');
    const large = await sharp(await picture(1400, 1400).png().toBuffer())
      .ensureAlpha()
      .composite([{ input: await sharp(hole).blur(3).png().toBuffer(), blend: 'dest-out' }])
      .png()
      .toBuffer();
    expect(large.length).toBeGreaterThan(MAX_STORED_BYTES);
    const result = await optimizeImage(large, 'cutout.png');
    expect(result.length).toBeLessThanOrEqual(MAX_STORED_BYTES);
    expect((await sharp(result).metadata()).hasAlpha).toBe(true);
    expect((await sharp(result).stats()).isOpaque).toBe(false);
  }, 60_000);

  it('turns a sideways photograph upright before dropping its metadata', async () => {
    const sideways = await picture(1800, 1200).jpeg({ quality: 100 }).withMetadata({ orientation: 6 }).toBuffer();
    expect(sideways.length).toBeGreaterThan(MAX_STORED_BYTES);
    const result = await optimizeImage(sideways, 'phone.jpg');
    expect(result.length).toBeLessThanOrEqual(MAX_STORED_BYTES);
    const { width, height, orientation, exif } = await sharp(result).metadata();
    expect(height! / width!).toBeCloseTo(1.5, 2);
    expect(orientation).toBeUndefined();
    expect(exif).toBeUndefined();
  }, 60_000);

  it('never flattens an animation: it is kept byte for byte, or refused', async () => {
    for (const [format, animated] of Object.entries(await animations())) {
      expect([format, isAnimated(animated)]).toEqual([format, true]);
      const allowed = pad(animated, MAX_STORED_BYTES);
      expect((await optimizeImage(allowed, format)).equals(allowed)).toBe(true);
      await expect(optimizeImage(pad(animated, MAX_STORED_BYTES + 1), format)).rejects.toMatchObject({
        status: 413,
        message: `${format} is 1.1 MB. Animated images are not compressed, so they must be 1 MB or smaller.`
      });
    }
  });

  it('does not mistake still images for animations', async () => {
    const still = sharp({ create: { width: 8, height: 8, channels: 4, background: '#ff000080' } });
    expect(isAnimated(await still.clone().png().toBuffer())).toBe(false);
    expect(isAnimated(await still.clone().webp().toBuffer())).toBe(false);
  });

  it('refuses a damaged file in plain words', async () => {
    const image = await picture(1400, 1400).png().toBuffer();
    const damaged = Buffer.concat([image.subarray(0, 60), Buffer.alloc(1_500_000, 7)]);
    await expect(optimizeImage(damaged, 'bad.png')).rejects.toMatchObject({ status: 415 });
  });
});

describe('iconPng', () => {
  const wide = () =>
    sharp({ create: { width: 400, height: 200, channels: 4, background: '#ff0000' } }).webp().toBuffer();
  const pixel = async (png: Buffer, x: number, y: number) => {
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
  };

  it('fits the whole picture into a square PNG, see-through around it', async () => {
    const png = await iconPng(await wide(), 32, null);
    expect(await sharp(png).metadata()).toMatchObject({ format: 'png', width: 32, height: 32 });
    expect((await pixel(png, 16, 1))[3]).toBe(0);
    expect((await pixel(png, 1, 16))[3]).toBe(255);
  });

  it('lays it on a colour when asked, leaving nothing see-through', async () => {
    const png = await iconPng(await wide(), 180, '00ff00');
    expect(await pixel(png, 90, 5)).toEqual([0, 255, 0, 255]);
  });
});
