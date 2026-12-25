'use client';

import * as React from 'react';
import { IconLibraryPhoto, IconPhoto, IconUpload } from '@tabler/icons-react';

import { MediaPicker } from '@/components/admin/customizer/controls/MediaPicker';
import { Button } from '@/components/ui';
import { cn } from '@/lib/design/cn';
import { uploadImages } from '@/lib/media/upload-client';

import type { PictureSize } from '../types';
import styles from './controls.module.css';

const COULD_NOT_UPLOAD = 'That picture could not be uploaded.';

export interface ImageFieldProps {
  label: string;
  /** The picture in a few words, for button names: "Upload logo". */
  noun: string;
  value: string;
  onChange: (url: string) => void;
  /** The picture used while this is empty. */
  fallback?: string | null;
  hint: string;
  /** Said in place of the hint while the fallback is in use. */
  fallbackHint?: string;
  /** What the button that empties the field says. */
  clearLabel: string;
  error?: string;
  /** A logo has to be seen whole. A photograph should fill its frame. @default 'cover' */
  fit?: 'cover' | 'contain';
  /** Told the chosen picture's real size once the browser has read it. */
  onMeasured?: (url: string, size: PictureSize) => void;
}

/**
 * A picture setting: what is in use now, and buttons to change it.
 *
 * @param props - {@link ImageFieldProps}
 * @returns A labelled group.
 */
export function ImageField({
  label,
  noun,
  value,
  onChange,
  fallback,
  hint,
  fallbackHint,
  clearLabel,
  error,
  fit = 'cover',
  onMeasured,
}: ImageFieldProps): React.ReactElement {
  const id = React.useId();
  const fileInput = React.useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = React.useState(false);
  const [refusal, setRefusal] = React.useState<string | null>(null);
  const [broken, setBroken] = React.useState<string | null>(null);
  const [picking, setPicking] = React.useState(false);

  const shown = value || fallback || '';

  /**
   * Upload the chosen file and use it.
   *
   * @param event - The file input's change.
   */
  const upload = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setUploading(true);
    setRefusal(null);
    try {
      const { media, failed } = await uploadImages([file]);
      if (media[0]) onChange(media[0].url);
      else setRefusal(failed[0]?.reason ?? COULD_NOT_UPLOAD);
    } catch {
      setRefusal(COULD_NOT_UPLOAD);
    } finally {
      setUploading(false);
    }
  };

  const problem =
    refusal ??
    error ??
    (value && broken === value ? 'That picture did not load. Upload it again.' : null);

  return (
    <div className={styles.group} role="group" aria-labelledby={`${id}-label`}>
      <span id={`${id}-label`} className={styles.legend}>
        {label}
      </span>
      <div className={styles.imageRow}>
        <div className={cn(styles.thumb, fit === 'contain' && styles.thumbWhole)}>
          {shown && broken !== shown ? (
            /* A merchant's picture can be on any host, which next/image would refuse. */
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={shown}
              alt=""
              onError={() => setBroken(shown)}
              onLoad={({ currentTarget }) => {
                if (!value) return;
                onMeasured?.(value, {
                  width: currentTarget.naturalWidth,
                  height: currentTarget.naturalHeight,
                });
              }}
            />
          ) : (
            <IconPhoto size={20} aria-hidden="true" />
          )}
        </div>
        <div className={styles.imageSide}>
          <div className={styles.imageButtons}>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<IconUpload size={14} />}
              loading={uploading}
              aria-label={`${value ? 'Replace' : 'Upload'} ${noun}`}
              onClick={() => fileInput.current?.click()}
            >
              {value ? 'Replace' : 'Upload'}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<IconLibraryPhoto size={14} />}
              aria-label={`Choose ${noun} from your images`}
              onClick={() => setPicking(true)}
            >
              Your images
            </Button>
            {value ? (
              <Button variant="ghost" size="sm" onClick={() => onChange('')}>
                {clearLabel}
              </Button>
            ) : null}
          </div>
          <p className={styles.message}>{!value && fallback && fallbackHint ? fallbackHint : hint}</p>
        </div>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        aria-label={`Choose ${noun}`}
        onChange={(event) => void upload(event)}
      />
      <MediaPicker
        opened={picking}
        onClose={() => setPicking(false)}
        currentUrl={value}
        onChoose={(url) => {
          setRefusal(null);
          onChange(url);
        }}
      />
      {problem ? (
        <p role="alert" className={cn(styles.message, styles.error)}>
          {problem}
        </p>
      ) : null}
    </div>
  );
}
