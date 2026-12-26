/**
 * Taking what a camera wrote about a photograph out of the file, without touching the picture.
 *
 * A phone records where it was. Uploads are served to anyone, so a merchant photographing stock at home
 * would publish their address. Re-encoding would remove it at a cost in quality; this copies the parts
 * that make the picture and leaves the rest behind.
 *
 * Parts are kept by name, not dropped by name, so a kind of metadata nobody listed is left out rather
 * than published. The one fact carried over is which way up the picture goes.
 */

import { crc32 } from 'node:zlib';
import { probeImage } from './image';

/** PNG chunks that affect the picture or its animation. */
const PNG_KEEP = new Set([
  'IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'mDCV', 'cLLI',
  'sBIT', 'bKGD', 'hIST', 'pHYs', 'acTL', 'fcTL', 'fdAT',
]);

/** WebP chunks that affect the picture or its animation. */
const WEBP_KEEP = new Set(['VP8X', 'VP8 ', 'VP8L', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

/** GIF application blocks browsers act on: how often to loop, and the colour profile. */
const GIF_KEEP = new Set(['NETSCAPE2.0', 'ANIMEXTS1.0', 'ICCRGBG1012']);

/**
 * Copy an image without its metadata.
 *
 * @param bytes - An image `probeImage` accepts.
 * @returns The same picture, or null when the file is too damaged to take apart.
 */
export function withoutMetadata(bytes: Buffer): Buffer | null {
  switch (probeImage(bytes)?.format) {
    case 'image/jpeg':
      return cleanJpeg(bytes);
    case 'image/png':
      return cleanPng(bytes);
    case 'image/webp':
      return cleanWebp(bytes);
    case 'image/gif':
      return cleanGif(bytes);
    default:
      return null;
  }
}

/**
 * Read which way up a photograph goes.
 *
 * @param exif - An Exif block, with or without its `Exif` label.
 * @returns 2 to 8 when it needs turning, otherwise null.
 */
function orientationOf(exif: Buffer): number | null {
  const tiff = exif.toString('latin1', 0, 4) === 'Exif' ? exif.subarray(6) : exif;
  if (tiff.length < 14) return null;
  const little = tiff.toString('latin1', 0, 2) === 'II';
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const start = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (start + 2 > tiff.length) return null;

  for (let i = 0, at = start + 2; i < u16(start) && at + 12 <= tiff.length; i += 1, at += 12) {
    if (u16(at) !== 0x0112) continue;
    const value = u16(at + 8);
    return value >= 2 && value <= 8 ? value : null;
  }
  return null;
}

/**
 * An Exif block that says which way up the picture goes and nothing else.
 *
 * @param orientation - From {@link orientationOf}.
 * @returns The block, without an `Exif` label.
 */
function orientationOnly(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM\0*', 0, 'latin1');
  tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8);
  tiff.writeUInt16BE(0x0112, 10);
  tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14);
  tiff.writeUInt16BE(orientation, 18);
  return tiff;
}

/**
 * JPEG. Stops at the end marker: phones append a second, smaller photograph after it, location and all.
 *
 * @param b - The file.
 * @returns The cleaned file, or null.
 */
function cleanJpeg(b: Buffer): Buffer | null {
  const kept: Buffer[] = [b.subarray(0, 2)];
  let at = 2;

  while (at + 1 < b.length) {
    const marker = b[at + 1];
    if (b[at] !== 0xff || marker === 0xff || marker === 0x00) {
      at += 1;
      continue;
    }
    if (marker === 0xd9) {
      kept.push(b.subarray(at, at + 2));
      return Buffer.concat(kept);
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      at += 2;
      continue;
    }

    if (at + 4 > b.length) return null;
    let end = at + 2 + b.readUInt16BE(at + 2);
    if (end < at + 4 || end > b.length) return null;
    const body = b.subarray(at + 4, end);
    const label = (text: string) => body.toString('latin1', 0, text.length) === text;

    if (marker === 0xda) {
      // The picture itself follows, unmarked, up to the next marker that is not part of it.
      while (end < b.length && !(b[end] === 0xff && b[end + 1] !== 0x00 && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) {
        end += 1;
      }
    }

    if (marker === 0xe1 && label('Exif\0')) {
      const orientation = orientationOf(body);
      if (orientation) {
        const exif = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), orientationOnly(orientation)]);
        kept.push(Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif);
      }
    } else if (
      (marker >= 0xc0 && marker <= 0xdf) ||
      (marker === 0xe0 && label('JFIF\0')) ||
      (marker === 0xe2 && label('ICC_PROFILE\0')) ||
      (marker === 0xee && label('Adobe'))
    ) {
      kept.push(b.subarray(at, end));
    }
    at = end;
  }
  // Cut short, but browsers draw what is there.
  return Buffer.concat(kept);
}

/**
 * PNG and animated PNG.
 *
 * @param b - The file.
 * @returns The cleaned file, or null.
 */
function cleanPng(b: Buffer): Buffer | null {
  const kept: Buffer[] = [b.subarray(0, 8)];
  for (let at = 8; at + 12 <= b.length; ) {
    const end = at + 12 + b.readUInt32BE(at);
    if (end > b.length) return null;
    const type = b.toString('latin1', at + 4, at + 8);
    if (PNG_KEEP.has(type)) kept.push(b.subarray(at, end));
    if (type === 'IEND') return Buffer.concat(kept);
    if (type === 'eXIf') {
      const orientation = orientationOf(b.subarray(at + 8, end - 4));
      if (orientation) {
        const body = Buffer.concat([Buffer.from('eXIf', 'latin1'), orientationOnly(orientation)]);
        const chunk = Buffer.alloc(body.length + 8);
        chunk.writeUInt32BE(body.length - 4, 0);
        body.copy(chunk, 4);
        chunk.writeUInt32BE(crc32(body), body.length + 4);
        kept.push(chunk);
      }
    }
    at = end;
  }
  return null;
}

/**
 * WebP, still or animated.
 *
 * @param b - The file.
 * @returns The cleaned file, or null.
 */
function cleanWebp(b: Buffer): Buffer | null {
  const kept: Buffer[] = [Buffer.from(b.subarray(0, 12))];
  const stop = Math.min(b.length, 8 + b.readUInt32LE(4));
  let header: Buffer | null = null;
  let turned = false;

  for (let at = 12; at + 8 <= stop; ) {
    const size = b.readUInt32LE(at + 4);
    if (at + 8 + size > b.length) return null;
    const end = at + 8 + size + (size % 2);
    const type = b.toString('latin1', at, at + 4);
    if (type === 'EXIF') {
      const orientation = orientationOf(b.subarray(at + 8, at + 8 + size));
      if (orientation) {
        const tiff = orientationOnly(orientation);
        const chunk = Buffer.alloc(8 + tiff.length);
        chunk.write('EXIF', 0, 'latin1');
        chunk.writeUInt32LE(tiff.length, 4);
        tiff.copy(chunk, 8);
        kept.push(chunk);
        turned = true;
      }
    } else if (WEBP_KEEP.has(type)) {
      const chunk = Buffer.from(b.subarray(at, end));
      kept.push(chunk);
      if (type === 'VP8X' && size >= 10) header = chunk;
    }
    at = end;
  }

  // The header announces which kinds of metadata follow: 0x08 is Exif, 0x04 is XMP.
  if (header) header[8] = (header[8] & ~0x0c) | (turned ? 0x08 : 0);
  const clean = Buffer.concat(kept);
  clean.writeUInt32LE(clean.length - 8, 4);
  return clean;
}

/**
 * GIF. It has no Exif, but holds comments and XMP, which can say the same things.
 *
 * @param b - The file.
 * @returns The cleaned file, or null.
 */
function cleanGif(b: Buffer): Buffer | null {
  if (b.length < 13) return null;
  /** The size of a colour table described by a packed byte. */
  const table = (packed: number) => (packed & 0x80 ? 3 * 2 ** ((packed & 7) + 1) : 0);
  /** Where a run of length-prefixed blocks ends. */
  const afterBlocks = (from: number) => {
    let at = from;
    while (at < b.length && b[at] !== 0) at += b[at] + 1;
    return at + 1;
  };

  let at = 13 + table(b[10]);
  const kept: Buffer[] = [b.subarray(0, at)];
  while (at < b.length) {
    if (b[at] === 0x3b) {
      kept.push(b.subarray(at, at + 1));
      return Buffer.concat(kept);
    }

    let end: number;
    let keep = true;
    if (b[at] === 0x2c && at + 10 < b.length) {
      end = afterBlocks(at + 11 + table(b[at + 9]));
    } else if (b[at] === 0x21 && at + 2 < b.length) {
      const kind = b[at + 1];
      end = afterBlocks(at + 2);
      keep =
        kind === 0xf9 || kind === 0x01 || (kind === 0xff && GIF_KEEP.has(b.toString('latin1', at + 3, at + 14)));
    } else {
      return null;
    }
    if (end > b.length) return null;
    if (keep) kept.push(b.subarray(at, end));
    at = end;
  }
  return Buffer.concat(kept);
}
