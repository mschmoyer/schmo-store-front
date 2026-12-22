/**
 * Downloading an authenticated file from the admin.
 *
 * Pointing `window.location` at the export would carry the session cookie, but a failure would then
 * navigate the merchant away from their work to a page of JSON. Fetching first keeps the error on
 * the screen it belongs to; the server still streams.
 */

/**
 * Fetch a file and hand it to the browser as a download.
 *
 * @param url - The endpoint to download from.
 * @param fallbackFilename - Used when the response carries no `Content-Disposition`.
 * @throws Error with a message suitable for showing the merchant.
 */
export async function downloadWithAuth(
  url: string,
  fallbackFilename: string
): Promise<void> {
  const response = await fetch(url);

  if (!response.ok) {
    /* The error body is JSON even though the success body is a file, so a failure reads as a
     * sentence rather than as a downloaded file containing an error object — which is what a naive
     * implementation hands the merchant. */
    const payload = await response.json().catch(() => null);
    throw new Error(payload?.error ?? `Download failed (${response.status})`);
  }

  const disposition = response.headers.get('content-disposition') ?? '';
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  const filename = match?.[1] ?? fallbackFilename;

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);

  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  /* Revoked on the next tick rather than immediately: revoking synchronously after `click()` can
   * race the browser's own read of the URL, and the download silently produces an empty file. */
  setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
}
