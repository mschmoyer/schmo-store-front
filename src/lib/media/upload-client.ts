/**
 * Uploading images from the browser: shrink, send in requests that fit, and read the answer.
 *
 * Every upload control goes through here. Each used to post the original file and parse the reply
 * as JSON, and the host refuses a large request in plain text before the app sees it, so the
 * merchant was told `Unexpected token 'R', "Request En"... is not valid JSON`.
 */

import { isAnimated, probeImage } from './image';
import {
  COMPRESSION_STEPS,
  MAX_FILES_PER_REQUEST,
  MAX_REQUEST_BYTES,
  MAX_SOURCE_BYTES,
  MAX_STORED_BYTES,
  MULTIPART_OVERHEAD_BYTES,
  formatSize
} from './limits';

/** One image as `/api/admin/media` returns it. */
export interface UploadedMedia {
  id: string;
  url: string;
  filename: string | null;
  alt_text: string | null;
}

/** What became of an upload. Files are reported on one by one. */
export interface UploadOutcome {
  media: UploadedMedia[];
  failed: { filename: string; reason: string }[];
}

/** Turns a chosen file into one that is ready to send. */
export type PrepareImage = (file: File) => Promise<File>;

/** The most one file can weigh and still fit in a request of its own. */
const MAX_SENDABLE_BYTES = MAX_REQUEST_BYTES - MULTIPART_OVERHEAD_BYTES;

/**
 * Shrink and upload images.
 *
 * @param files - The files the merchant chose.
 * @param prepare - Replaces {@link shrinkImage} in tests, where there is no canvas.
 * @returns The images stored, and each file that was not with the reason why.
 */
export async function uploadImages(
  files: File[],
  prepare: PrepareImage = shrinkImage
): Promise<UploadOutcome> {
  const outcome: UploadOutcome = { media: [], failed: [] };
  const ready: File[] = [];

  /* One at a time: several decoded photographs at once can exhaust a phone's memory. */
  for (const file of files) {
    try {
      ready.push(await prepare(file));
    } catch (error) {
      outcome.failed.push({ filename: file.name, reason: messageOf(error) });
    }
  }

  for (const batch of batchFiles(ready)) {
    try {
      const result = await send(batch);
      outcome.media.push(...result.media);
      outcome.failed.push(...result.failed);
    } catch (error) {
      /* Earlier batches are already stored, so they are still reported. */
      outcome.failed.push(...batch.map(({ name }) => ({ filename: name, reason: messageOf(error) })));
    }
  }
  return outcome;
}

/**
 * Group files so that no request passes the size or count limit.
 *
 * @param files - Files ready to send, in order.
 * @returns The files of each request, in the same order.
 */
export function batchFiles(files: File[]): File[][] {
  const batches: File[][] = [];
  let room = 0;
  for (const file of files) {
    const cost = file.size + MULTIPART_OVERHEAD_BYTES;
    const current = batches[batches.length - 1];
    if (!current || cost > room || current.length >= MAX_FILES_PER_REQUEST) {
      batches.push([file]);
      room = MAX_REQUEST_BYTES - cost;
    } else {
      current.push(file);
      room -= cost;
    }
  }
  return batches;
}

/**
 * Post one request's worth of files.
 *
 * @param files - The files to send.
 * @returns What the server said about each.
 */
async function send(files: File[]): Promise<UploadOutcome> {
  const body = new FormData();
  for (const file of files) body.append('files', file);

  let response: Response;
  try {
    response = await fetch('/api/admin/media', { method: 'POST', body });
  } catch {
    throw new Error('The upload did not reach the server. Check your connection and try again.');
  }
  return readUploadResponse(response);
}

/**
 * Read an upload response that may not be ours.
 *
 * @param response - Whatever came back, possibly an error page from the host.
 * @returns The outcome the route reported.
 * @throws {Error} With a sentence a merchant can act on when the request as a whole was refused.
 */
export async function readUploadResponse(response: Response): Promise<UploadOutcome> {
  let payload: (Partial<UploadOutcome> & { error?: unknown }) | null = null;
  try {
    payload = JSON.parse(await response.text());
  } catch {
    /* Not JSON. The status says what can be said. */
  }

  const media = Array.isArray(payload?.media) ? payload.media : [];
  const failed = Array.isArray(payload?.failed) ? payload.failed : [];
  if (media.length > 0 || failed.length > 0) return { media, failed };

  if (typeof payload?.error === 'string' && payload.error) throw new Error(payload.error);
  if (response.status === 413) {
    throw new Error('The upload was too large for the server. Try a smaller image, or fewer at once.');
  }
  if (response.status === 401) {
    throw new Error('Your session has expired. Sign in again to upload images.');
  }
  throw new Error(`The server could not take the upload (error ${response.status}). Try again in a moment.`);
}

/**
 * Compress an image in the browser until it fits within {@link MAX_STORED_BYTES}.
 *
 * WebP where the browser can write it. Where it cannot, JPEG for opaque images and PNG for
 * transparent ones; a PNG only has to fit in a request, and the server finishes the job.
 *
 * @param file - The chosen file.
 * @returns The original when it is small enough or cannot be decoded here but still fits.
 * @throws {Error} When the file cannot be sent, with the reason.
 */
export async function shrinkImage(file: File): Promise<File> {
  if (file.size <= MAX_STORED_BYTES) return file;
  if (file.size > MAX_SOURCE_BYTES) {
    throw new Error(`It is ${formatSize(file.size)}. The limit is ${formatSize(MAX_SOURCE_BYTES)}.`);
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!probeImage(bytes)) throw new Error('It is not a JPEG, PNG, GIF or WebP image.');
  if (isAnimated(bytes)) {
    throw new Error(
      `It is ${formatSize(file.size)}. Animated images are not compressed, so they must be ` +
        `${formatSize(MAX_STORED_BYTES)} or smaller.`
    );
  }

  let bitmap: ImageBitmap;
  try {
    /* Applies the camera's rotation tag, which the re-encoded file will not carry. */
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    if (file.size <= MAX_SENDABLE_BYTES) return file;
    throw new Error('This browser could not open it. Try exporting it again as a JPEG.');
  }

  try {
    for (const { edge, quality } of COMPRESSION_STEPS) {
      const blob = await encode(bitmap, edge, quality / 100);
      /* PNG has no quality setting, so once one fits a request more steps would only cost pixels. */
      const limit = blob.type === 'image/png' ? MAX_SENDABLE_BYTES : MAX_STORED_BYTES;
      if (blob.size <= limit) return new File([blob], rename(file.name, blob.type), { type: blob.type });
    }
    throw new Error(
      `It could not be brought down to ${formatSize(MAX_STORED_BYTES)} without visibly spoiling it. ` +
        'Try a smaller or simpler version.'
    );
  } finally {
    bitmap.close();
  }
}

/**
 * Draw an image at a given size and encode it.
 *
 * @param bitmap - The decoded image.
 * @param edge - The longest side allowed. Never enlarges.
 * @param quality - 0 to 1.
 * @returns The encoded file, whose `type` is what the browser actually wrote.
 */
async function encode(bitmap: ImageBitmap, edge: number, quality: number): Promise<Blob> {
  const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser could not resize it.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  const write = (type: string): Promise<Blob> =>
    new Promise((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('This browser could not compress it.'))),
        type,
        quality
      )
    );

  /* A browser that cannot write WebP hands back a PNG instead of failing. */
  const webp = await write('image/webp');
  if (webp.type === 'image/webp') return webp;

  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let alpha = 3; alpha < data.length; alpha += 4) {
    if (data[alpha] !== 255) return webp;
  }
  return write('image/jpeg');
}

/**
 * Give a re-encoded file the extension its new format needs.
 *
 * @param name - The original filename.
 * @param type - The new MIME type.
 * @returns The new filename.
 */
function rename(name: string, type: string): string {
  const extension = type === 'image/jpeg' ? 'jpg' : type.replace('image/', '');
  return `${name.replace(/\.[^.]+$/, '') || 'image'}.${extension}`;
}

/**
 * The message of something thrown.
 *
 * @param error - Anything.
 * @returns Its message, or a general one.
 */
function messageOf(error: unknown): string {
  return error instanceof Error && error.message ? error.message : 'It could not be uploaded.';
}
