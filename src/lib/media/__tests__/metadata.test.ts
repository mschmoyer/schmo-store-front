/**
 * @jest-environment node
 */

/** Real files from the real encoder, with the kinds of note a phone leaves in them. */
import sharp, { type Sharp } from 'sharp';
import { isAnimated } from '../image';
import { optimizeImage } from '../optimize';

const PLACE = 'SECRET-PLACE-51.5007N';

/** A lopsided picture, so that turning it shows. */
const picture = () =>
  sharp({ create: { width: 40, height: 20, channels: 3, background: 'white' } }).composite([
    { input: { create: { width: 10, height: 10, channels: 3, background: 'red' } }, left: 0, top: 0 },
  ]);

const noted = (image: Sharp, orientation?: number) =>
  image
    .withExif({ IFD0: { Copyright: PLACE }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } })
    .withXmp(`<x:xmpmeta xmlns:x="adobe:ns:meta/"><a>${PLACE}</a></x:xmpmeta>`)
    .withMetadata(orientation ? { orientation } : {});

/** What a browser draws: pixels, turned as the file asks. */
const drawn = (bytes: Buffer) => sharp(bytes).rotate().raw().toBuffer();

const says = (bytes: Buffer) => bytes.includes(PLACE) || bytes.includes('GPS');

it.each(['jpeg', 'png', 'webp'] as const)('removes the place from a small %s and changes no pixel', async (format) => {
  const file = await noted(picture()).toFormat(format).toBuffer();
  expect(says(file)).toBe(true);
  const kept = await optimizeImage(file, 'a');
  expect(says(kept)).toBe(false);
  const { exif, xmp } = await sharp(kept).metadata();
  expect([exif, xmp]).toEqual([undefined, undefined]);
  expect((await drawn(kept)).equals(await drawn(file))).toBe(true);
});

it.each(['jpeg', 'png', 'webp'] as const)('keeps a sideways %s the right way up', async (format) => {
  const file = await noted(picture(), 6).toFormat(format).toBuffer();
  const kept = await optimizeImage(file, 'a');
  expect(says(kept)).toBe(false);
  expect((await sharp(kept).metadata()).orientation).toBe((await sharp(file).metadata()).orientation);
  expect((await drawn(kept)).equals(await drawn(file))).toBe(true);
});

it('keeps a progressive photograph and its colour profile', async () => {
  const file = await noted(picture()).withIccProfile('p3').jpeg({ progressive: true }).toBuffer();
  const kept = await optimizeImage(file, 'a');
  const { icc, isProgressive } = await sharp(kept).metadata();
  expect([Boolean(icc), isProgressive]).toEqual([true, true]);
  expect((await drawn(kept)).equals(await drawn(file))).toBe(true);
});

it('drops the second photograph a phone appends after the first', async () => {
  const first = await picture().jpeg().toBuffer();
  const file = Buffer.concat([first, await noted(picture()).jpeg().toBuffer()]);
  expect((await optimizeImage(file, 'a')).equals(first)).toBe(true);
});

it('removes comments from a GIF and leaves it moving', async () => {
  const frame = (background: string) =>
    sharp({ create: { width: 8, height: 8, channels: 3, background } }).png().toBuffer();
  const gif = await sharp([await frame('red'), await frame('blue')], { join: { animated: true } }).gif().toBuffer();
  const comment = Buffer.concat([Buffer.from([0x21, 0xfe, PLACE.length]), Buffer.from(PLACE), Buffer.from([0])]);
  const kept = await optimizeImage(Buffer.concat([gif.subarray(0, -1), comment, gif.subarray(-1)]), 'a');
  expect(kept.equals(gif)).toBe(true);
  expect(isAnimated(kept)).toBe(true);
});

it('refuses a small damaged file instead of storing it as it came', async () => {
  const png = await picture().png().toBuffer();
  await expect(optimizeImage(png.subarray(0, 50), 'bad.png')).rejects.toMatchObject({ status: 415 });
});
