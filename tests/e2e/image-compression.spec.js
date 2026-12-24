// @ts-check
/**
 * The browser half of image uploads, on a real canvas.
 *
 * Safari cannot write WebP: asked to, `canvas.toBlob` quietly returns a PNG. The code then falls back
 * to JPEG, which has no transparency, so a mistake there turns a cut-out product photo's background
 * black. In WebKit these tests meet that behaviour for real; elsewhere it is reproduced.
 *
 * The modules are served to a blank page, so none of this needs the app or a database.
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');
const { test, expect } = require('@playwright/test');

const ORIGIN = 'http://image-compression.test';

/** Compile one of the upload modules for the browser. */
function moduleSource(name) {
  const file = path.join(__dirname, '../../src/lib/media', `${name}.ts`);
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 }
  });
  return outputText.replace(/from '\.\/([\w-]+)'/g, "from './$1.js'");
}

/**
 * Draw a noisy PNG in the page, shrink it, and describe the result.
 *
 * @param {import('@playwright/test').Page} page
 * @param {{ width: number, height: number, clear?: [number, number, number, number], alpha?: number,
 *   webp?: boolean, encodedSize?: number }} image - `clear` is a rectangle made fully transparent.
 *   `encodedSize` pads whatever the browser encodes to that many bytes.
 */
function shrink(page, image) {
  return page.evaluate(async ({ width, height, clear, alpha = 1, webp = false, encodedSize = 0 }) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    const context = canvas.getContext('2d');
    /* Fresh noise per tile: a repeated one compresses too well to need shrinking. */
    const tile = new ImageData(128, 128);
    for (let x = 0; x < width; x += 128) {
      for (let y = 0; y < height; y += 128) {
        crypto.getRandomValues(tile.data);
        for (let i = 3; i < tile.data.length; i += 4) tile.data[i] = Math.round(alpha * 255);
        context.putImageData(tile, x, y);
      }
    }
    if (clear) context.clearRect(...clear);
    const source = await new Promise((done) => canvas.toBlob(done, 'image/png'));

    if (!webp) {
      const original = HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob = function (done, type, quality) {
        const finish = (blob) =>
          done(
            blob.size < encodedSize
              ? new Blob([blob, new Uint8Array(encodedSize - blob.size)], { type: blob.type })
              : blob
          );
        return original.call(this, finish, type === 'image/webp' ? 'image/png' : type, quality);
      };
    }
    const { shrinkImage } = await import('/upload-client.js');
    let result;
    try {
      result = await shrinkImage(new File([source], 'photo.png', { type: 'image/png' }));
    } catch (error) {
      return { sourceSize: source.size, error: error.message };
    }
    const bitmap = await createImageBitmap(result);
    const out = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
    const drawn = out.getContext('2d');
    drawn.drawImage(bitmap, 0, 0);
    const { data } = drawn.getImageData(0, 0, out.width, out.height);
    let lowest = 255;
    for (let i = 3; i < data.length; i += 4) lowest = Math.min(lowest, data[i]);
    return {
      sourceSize: source.size, type: result.type, name: result.name, size: result.size, lowest,
      corner: data[3], ratio: out.width / out.height, width: out.width
    };
  }, image);
}

test.beforeEach(async ({ page }) => {
  await page.route(`${ORIGIN}/**`, (route) => {
    const name = /\/([\w-]+)\.js$/.exec(route.request().url())?.[1];
    return name
      ? route.fulfill({ contentType: 'text/javascript', body: moduleSource(name) })
      : route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
  });
  await page.goto(ORIGIN);
});

test.describe('without a WebP encoder, as in Safari', () => {
  test('a transparent PNG stays a transparent PNG', async ({ page }) => {
    const result = await shrink(page, { width: 1600, height: 800, clear: [0, 0, 1000, 800] });
    expect(result.sourceSize).toBeGreaterThan(1_000_000);
    expect(result).toMatchObject({ type: 'image/png', name: 'photo.png', corner: 0, lowest: 0 });
    expect(result.size).toBeLessThan(4_000_000);
    expect(result.ratio).toBeCloseTo(2, 2);
  });

  test('a small see-through detail is not lost when the image is scaled down', async ({ page }) => {
    const result = await shrink(page, { width: 3000, height: 1500, clear: [1501, 701, 3, 3] });
    expect(result.type ?? result.error).toMatch(/^image\/png$|could not be brought down/);
    if (result.type) expect(result.lowest).toBeLessThan(255);
  });

  test('a faintly translucent image is not made solid', async ({ page }) => {
    const result = await shrink(page, { width: 800, height: 800, alpha: 0.98 });
    expect(result.type).toBe('image/png');
    expect(result.lowest).toBeLessThan(255);
  });

  test('an opaque PNG becomes a JPEG within 1 MB', async ({ page }) => {
    const result = await shrink(page, { width: 1600, height: 800 });
    expect(result).toMatchObject({ type: 'image/jpeg', name: 'photo.jpg', lowest: 255 });
    expect(result.size).toBeLessThanOrEqual(1_000_000);
  });

  test('1,000,000 bytes is accepted, and one more is refused with a reason', async ({ page }) => {
    const image = { width: 1600, height: 800 };
    expect((await shrink(page, { ...image, encodedSize: 1_000_000 })).size).toBe(1_000_000);
    await page.reload();
    const refused = await shrink(page, { ...image, encodedSize: 1_000_001 });
    expect(refused.error).toContain('could not be brought down to 1 MB without visibly spoiling it');
  });
});

test('a browser with WebP keeps transparency too', async ({ page, browserName }) => {
  test.skip(browserName === 'webkit', 'Safari cannot write WebP');
  const result = await shrink(page, { width: 1600, height: 800, clear: [0, 0, 1000, 800], webp: true });
  expect(result).toMatchObject({ type: 'image/webp', corner: 0, lowest: 0 });
  expect(result.size).toBeLessThanOrEqual(1_000_000);
});
