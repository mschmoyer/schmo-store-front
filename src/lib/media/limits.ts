/**
 * How big an image may be at each step between a merchant's disk and the database.
 *
 * Shared by the browser and the server, so the number a merchant reads is the number enforced. The
 * hosting platform sets the ceiling: Vercel answers 413, in plain text and before any of this code
 * runs, when a request body passes 4.5 MB. The old limit of 10 MB here could never be reached.
 *
 * Sizes are decimal, matching what Finder and Vercel both mean by "MB".
 */

/** Vercel's documented request body limit. The whole request, not each file. */
export const PLATFORM_REQUEST_BYTES = 4_500_000;

/** The most the browser puts in one request, leaving room for headers and multipart framing. */
export const MAX_REQUEST_BYTES = 4_000_000;

/** Allowance for one file's multipart boundary, headers and filename. */
export const MULTIPART_OVERHEAD_BYTES = 2_000;

/**
 * The most one stored image may weigh, with no exceptions. A file already this small keeps its picture
 * exactly as uploaded. A larger still image is compressed until it fits, and an animation is refused.
 */
export const MAX_STORED_BYTES = 1_000_000;

/** The most one store's images may weigh together. They live in the database, which is paid for by size. */
export const MAX_LIBRARY_BYTES = 500_000_000;

/** The largest file the browser will open to shrink. Decoding far bigger ones can crash a tab. */
export const MAX_SOURCE_BYTES = 25_000_000;

/** Most files the upload route takes in one request. */
export const MAX_FILES_PER_REQUEST = 20;

/**
 * Size and quality steps, best first. The first result within {@link MAX_STORED_BYTES} wins, so an
 * image loses pixels only when lower quality alone was not enough. Nothing goes below quality 75,
 * where photographs start to show it. An image too big even at the last step is refused, because
 * going further would spoil it.
 */
export const COMPRESSION_STEPS: readonly { edge: number; quality: number }[] = [
  { edge: 2400, quality: 90 },
  { edge: 2400, quality: 82 },
  { edge: 2400, quality: 75 },
  { edge: 2000, quality: 80 },
  { edge: 1600, quality: 80 },
  { edge: 1200, quality: 75 }
];

/**
 * Format a byte count for a message a merchant reads.
 *
 * Rounds up, so a file one byte over a limit never reads as being exactly at it.
 *
 * @param bytes - The size.
 * @returns A short label such as "1.4 MB" or "1 MB".
 */
export function formatSize(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1_000_000) return `${Math.ceil(bytes / 1000)} KB`;
  return `${Math.ceil(bytes / 100_000) / 10} MB`;
}
