'use client';

import React from 'react';
import { Badge, Text, UnstyledButton } from '@mantine/core';

import { MAX_DRAFT_IMAGES, type PageImage } from '@/lib/catalog/page-import/types';

import styles from './fromPage.module.css';

/** Props for {@link PageImages}. */
export interface PageImagesProps {
  images: readonly PageImage[];
  /** The picked addresses, main image first. */
  picked: readonly string[];
  onChange: (picked: string[]) => void;
}

/**
 * Picks which of the page's images to copy.
 *
 * These are the site's own files, loaded by the merchant's browser without saying where from. They are
 * plain `img` elements because the image optimizer must never be pointed at an untrusted address.
 *
 * @param props - {@link PageImagesProps}
 * @returns The grid.
 */
export function PageImages({ images, picked, onChange }: PageImagesProps): React.ReactElement {
  const full = picked.length >= MAX_DRAFT_IMAGES;
  return (
    <>
      <ul className={styles.images} aria-label="Images on the page">
        {images.map(({ url }, at) => {
          const on = picked.includes(url);
          return (
            <li key={url}>
              <UnstyledButton
                className={styles.image}
                aria-pressed={on}
                aria-label={`Image ${at + 1}${picked[0] === url ? ', main image' : ''}`}
                disabled={!on && full}
                onClick={() => onChange(on ? picked.filter((other) => other !== url) : [...picked, url])}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className={styles.picture} src={url} alt="" loading="lazy" referrerPolicy="no-referrer" />
                {on && (
                  <Badge className={styles.tag} size="xs">
                    {picked[0] === url ? 'Main' : picked.indexOf(url) + 1}
                  </Badge>
                )}
              </UnstyledButton>
            </li>
          );
        })}
      </ul>
      <Text size="xs" c="dimmed" role="status">
        {picked.length} of {images.length} picked{full ? `, the most a product can have` : ''}. The first one
        you pick is the main image.
      </Text>
    </>
  );
}
