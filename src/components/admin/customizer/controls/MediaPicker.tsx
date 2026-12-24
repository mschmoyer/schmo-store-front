'use client';

/**
 * Choose an image this shop has already uploaded.
 */

import * as React from 'react';
import { IconPhotoPlus } from '@tabler/icons-react';

import { Button, EmptyState, Modal } from '@/components/ui';

import { LIBRARY_PAGE_SIZE, fetchLibrary, type LibraryImage } from './media-client';
import styles from './choices.module.css';

export interface MediaPickerProps {
  opened: boolean;
  onClose: () => void;
  /** The image in use now, marked in the grid. */
  currentUrl: string;
  /**
   * Use an image.
   * @param url - Its address
   */
  onChoose: (url: string) => void;
}

/**
 * The library dialog.
 * @param props - {@link MediaPickerProps}
 * @returns A modal grid of the shop's uploads
 */
export function MediaPicker({
  opened,
  onClose,
  currentUrl,
  onChoose,
}: MediaPickerProps): React.ReactElement {
  const [images, setImages] = React.useState<LibraryImage[]>([]);
  const [total, setTotal] = React.useState<number | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  /** Outdates a reply that arrives after the dialog was closed or reopened. */
  const request = React.useRef(0);

  const load = React.useCallback(async (offset: number): Promise<void> => {
    const mine = (request.current += 1);
    setLoading(true);
    setError(null);
    try {
      const page = await fetchLibrary(offset);
      if (mine !== request.current) return;
      setTotal(page.total);
      // An upload in another tab shifts the pages, so the same image can arrive twice.
      setImages((seen) => {
        if (offset === 0) return page.media;
        const known = new Set(seen.map((image) => image.id));
        return [...seen, ...page.media.filter((image) => !known.has(image.id))];
      });
    } catch (cause) {
      if (mine !== request.current) return;
      setError(cause instanceof Error ? cause.message : 'Your images could not be loaded.');
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, []);

  // Fetched on every opening, so an upload made since the last one is there.
  React.useEffect(() => {
    if (!opened) return undefined;
    void load(0);
    return () => {
      request.current += 1;
    };
  }, [opened, load]);

  const firstLoad = loading && images.length === 0;
  const empty = !loading && !error && images.length === 0;

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      size="lg"
      title="Choose from your images"
      description="Everything uploaded to this shop, newest first."
    >
      {error ? (
        <div className={styles.libraryError} role="alert">
          <span>{error}</span>
          <Button variant="secondary" size="sm" onClick={() => void load(images.length)}>
            Try again
          </Button>
        </div>
      ) : null}

      {empty ? (
        <EmptyState
          compact
          illustration={<IconPhotoPlus size={34} stroke={1.4} aria-hidden="true" />}
          title="No images yet"
          description="Images you upload anywhere in your shop appear here, ready to use again."
          action={
            <Button variant="secondary" size="sm" onClick={onClose}>
              Close and upload one
            </Button>
          }
        />
      ) : null}

      <div aria-busy={loading}>
        <ul className={styles.library} aria-label="Your images">
          {images.map((image, index) => {
            const name = image.alt_text || image.filename || `Image ${index + 1}`;
            const current = image.url === currentUrl;
            return (
              <li key={image.id}>
                <button
                  type="button"
                  className={styles.libraryItem}
                  aria-pressed={current}
                  title={name}
                  onClick={() => {
                    onChoose(image.url);
                    onClose();
                  }}
                >
                  <span className={styles.libraryThumb}>
                    {/* Already compressed on upload, and next/image would only add a hop. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={image.url} alt="" loading="lazy" decoding="async" />
                  </span>
                  <span className={styles.libraryName}>{name}</span>
                  <span className={styles.libraryMeta}>
                    {current
                      ? 'In use here'
                      : image.width && image.height
                        ? `${image.width} × ${image.height}`
                        : ' '}
                  </span>
                </button>
              </li>
            );
          })}
          {firstLoad
            ? Array.from({ length: 8 }, (_, index) => (
                <li key={`loading-${index}`} aria-hidden="true">
                  <span className={styles.librarySkeleton} />
                </li>
              ))
            : null}
        </ul>
        {firstLoad ? (
          <p className={styles.srOnly} role="status">
            Loading your images
          </p>
        ) : null}
      </div>

      {total !== null && images.length > 0 ? (
        <div className={styles.libraryFoot}>
          <span role="status">
            {images.length} of {total} {total === 1 ? 'image' : 'images'}
          </span>
          {images.length < total ? (
            <Button
              variant="secondary"
              size="sm"
              loading={loading}
              onClick={() => void load(images.length)}
            >
              Show {Math.min(LIBRARY_PAGE_SIZE, total - images.length)} more
            </Button>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}
