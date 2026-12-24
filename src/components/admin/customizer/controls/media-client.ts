/**
 * Reads the shop's image library for the picker.
 *
 * The store comes from the session on the server; nothing here can name another one.
 */

/** One uploaded image, as `GET /api/admin/media` lists it. */
export interface LibraryImage {
  id: string;
  url: string;
  filename: string | null;
  alt_text: string | null;
  width: number | null;
  height: number | null;
}

/** One page of the library. */
export interface LibraryPage {
  media: LibraryImage[];
  total: number;
}

/** Thumbnails fetched at a time. */
export const LIBRARY_PAGE_SIZE = 24;

/**
 * Fetch a page of this shop's uploads, newest first.
 * @param offset - How many to skip
 * @returns The images and how many there are in all
 * @throws {Error} With a sentence to show the merchant
 */
export async function fetchLibrary(offset = 0): Promise<LibraryPage> {
  const response = await fetch(`/api/admin/media?limit=${LIBRARY_PAGE_SIZE}&offset=${offset}`);
  if (response.status === 401) {
    throw new Error('Your session has expired. Sign in again to see your images.');
  }
  const body = (await response.json().catch(() => null)) as
    | (Partial<LibraryPage> & { success?: boolean })
    | null;
  if (!response.ok || !Array.isArray(body?.media)) {
    throw new Error('Your images could not be loaded. Try again in a moment.');
  }
  return { media: body.media, total: Number(body.total ?? body.media.length) };
}
