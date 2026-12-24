'use client';

/**
 * Choosing a variant's picture from the product's own uploads.
 *
 * A variant stores a media id, so only images this platform holds can be chosen. A pasted or
 * ShipStation URL has no id and is deliberately not offered.
 */

import React from 'react';
import { Button, Group, Modal, Stack, Text, UnstyledButton } from '@mantine/core';
import { IconPhotoOff } from '@tabler/icons-react';

import styles from './variants.module.css';

/** An uploaded image of this product. */
export interface ProductImage {
  id: string;
  url: string;
}

const MEDIA_URL = /^\/api\/media\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})/i;

/**
 * The uploaded images among a product's image URLs.
 *
 * @param urls - Featured and gallery URLs, which may point anywhere.
 * @returns One entry per stored image.
 */
export function uploadedImages(urls: readonly (string | null | undefined)[]): ProductImage[] {
  const found = new Map<string, ProductImage>();
  for (const url of urls) {
    const id = url ? MEDIA_URL.exec(url)?.[1] : undefined;
    if (url && id) found.set(id, { id, url });
  }
  return [...found.values()];
}

/** Props for {@link ImagePickerModal}. */
export interface ImagePickerModalProps {
  opened: boolean;
  images: readonly ProductImage[];
  selected: string | null;
  onPick: (mediaId: string | null) => void;
  onClose: () => void;
}

/**
 * A grid of the product's images.
 *
 * @param props - {@link ImagePickerModalProps}
 * @returns The dialog.
 */
export function ImagePickerModal({
  opened,
  images,
  selected,
  onPick,
  onClose,
}: ImagePickerModalProps): React.ReactElement {
  return (
    <Modal opened={opened} onClose={onClose} title="Choose a variant image" size="lg" zIndex={300}>
      <Stack>
        {images.length === 0 && (
          <Text size="sm">
            This product has no uploaded images yet. Upload one under Product Images and save the
            product first.
          </Text>
        )}
        <Group gap="sm">
          {images.map((image, at) => (
            <UnstyledButton
              key={image.id}
              className={styles.pick}
              aria-label={`Use product image ${at + 1}`}
              aria-pressed={selected === image.id}
              onClick={() => onPick(image.id)}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image.url} alt="" className={styles.pickImage} />
            </UnstyledButton>
          ))}
        </Group>
        <Group justify="space-between">
          <Button
            variant="light"
            leftSection={<IconPhotoOff size={16} />}
            onClick={() => onPick(null)}
          >
            No image
          </Button>
          <Button variant="default" onClick={onClose}>
            Cancel
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
