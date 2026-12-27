/** A real image for tests that need an upload to be distinct and do not care what it shows. */

import { randomUUID } from 'node:crypto';

/**
 * Make a one-pixel GIF unlike any other.
 *
 * @returns The file, its colour table holding a random id.
 */
export function uniqueGif(): Uint8Array<ArrayBuffer> {
  return new Uint8Array([
    ...Buffer.from('GIF89a\x01\x00\x01\x00\x83\x00\x00', 'latin1'),
    ...Buffer.from(randomUUID().padEnd(48, '\0')),
    ...[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b],
  ]);
}
