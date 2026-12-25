import * as React from 'react';
import { IconPhotoOff } from '@tabler/icons-react';

import { Skeleton } from '@/components/ui';

import type { CardRender } from '../useCardRender';
import styles from './preview.module.css';

export interface CardImageProps {
  card: CardRender;
  storeName: string;
}

/**
 * The rendered card itself, always in the space it will take.
 *
 * @param props - {@link CardImageProps}
 * @returns The latest card, or a placeholder before the first one.
 */
export function CardImage({ card, storeName }: CardImageProps): React.ReactElement {
  return (
    <div className={styles.card}>
      {card.url ? (
        /* A blob: address, which next/image refuses. */
        // eslint-disable-next-line @next/next/no-img-element
        <img src={card.url} alt={`Link preview picture for ${storeName}`} />
      ) : card.status === 'drawing' ? (
        <Skeleton height="100%" radius="0" />
      ) : (
        <IconPhotoOff size={28} aria-hidden="true" />
      )}
    </div>
  );
}
