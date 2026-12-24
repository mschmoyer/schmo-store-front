import { IconMovie, IconPhoto } from '@tabler/icons-react';

import styles from './Placeholder.module.css';

/**
 * Stands where a picture or video will go, in the customizer preview only.
 *
 * @param props.label - What to add
 * @param props.kind - Which mark to draw
 * @returns A block filling its parent
 */
export function Placeholder({ label, kind = 'image' }: { label: string; kind?: 'image' | 'video' }) {
  const Icon = kind === 'video' ? IconMovie : IconPhoto;
  return (
    <span className={styles.placeholder}>
      <Icon size={32} stroke={1.5} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
