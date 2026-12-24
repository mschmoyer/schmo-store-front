'use client';

/**
 * Image control: upload one, choose one uploaded before, or paste an address.
 *
 * It *shows* the image, so a typo is visible here rather than discovered on the live shop.
 */

import * as React from 'react';
import { IconLibraryPhoto, IconPhoto, IconUpload, IconX } from '@tabler/icons-react';

import { Input } from '@/components/ui';
import { uploadImages } from '@/lib/media/upload-client';

import { asText } from './BasicControls';
import { MediaPicker } from './MediaPicker';
import type { SettingControlProps } from './types';
import styles from './controls.module.css';

/**
 * Upload, library and URL entry, with a live thumbnail.
 * @param props - {@link SettingControlProps}
 * @returns A labelled image field
 */
export function ImageControl({
  field,
  value,
  onChange,
  controlId,
  notice,
  disabled,
}: SettingControlProps): React.ReactElement {
  const url = asText(value);
  const [broken, setBroken] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [uploadError, setUploadError] = React.useState<string | null>(null);
  const [picking, setPicking] = React.useState(false);
  /** Mounted on first use: every image field having a dialog in waiting would be a lot of dialogs. */
  const [pickerUsed, setPickerUsed] = React.useState(false);
  const fileInput = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    setBroken(false);
  }, [url]);

  /**
   * Upload a chosen file through the media library and set its stored URL.
   *
   * A refusal shows its reason inline and leaves the URL box usable, rather than
   * pretending an upload happened.
   *
   * @param event - The file input change
   */
  const onFile = async (event: React.ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setUploading(true);
    setUploadError(null);
    try {
      const { media, failed } = await uploadImages([file]);
      const uploaded = media[0]?.url;
      if (!uploaded) {
        setUploadError(failed[0]?.reason ?? 'That image could not be uploaded.');
        return;
      }
      onChange(uploaded);
    } catch {
      setUploadError('That image could not be uploaded.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={controlId}>
        {field.label}
      </label>
      <div className={styles.imagePreview}>
        {url && !broken ? (
          // A merchant-supplied URL on any host: next/image cannot serve it
          // without a config change we do not own, so this stays a plain img.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" onError={() => setBroken(true)} />
        ) : (
          <span>
            <IconPhoto size={18} className={styles.inlineIcon} aria-hidden="true" />
            {url ? 'That image did not load' : 'No image yet'}
          </span>
        )}
      </div>

      <div className={styles.imageUploadRow}>
        <button
          type="button"
          className={styles.uploadButton}
          onClick={() => fileInput.current?.click()}
          disabled={disabled || uploading}
        >
          <IconUpload size={14} aria-hidden="true" />
          {uploading ? 'Uploading…' : 'Upload image'}
        </button>
        <button
          type="button"
          className={styles.uploadButton}
          onClick={() => {
            setPickerUsed(true);
            setPicking(true);
          }}
          disabled={disabled || uploading}
        >
          <IconLibraryPhoto size={14} aria-hidden="true" />
          Choose from your images
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          hidden
          onChange={onFile}
          aria-label={`Upload ${field.label}`}
        />
      </div>
      {uploadError ? (
        <p className={styles.uploadHint} role="status">
          {uploadError}
        </p>
      ) : null}

      <Input
        id={controlId}
        hint={field.help ?? 'Or paste an image URL (https).'}
        value={url}
        size="sm"
        spellCheck={false}
        disabled={disabled}
        placeholder="https://…"
        rightSection={
          url ? (
            <button
              type="button"
              className={styles.tinyButton}
              aria-label={`Clear ${field.label}`}
              onClick={() => onChange('')}
            >
              <IconX size={14} aria-hidden="true" />
            </button>
          ) : undefined
        }
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      {notice}
      {pickerUsed ? (
        <MediaPicker
          opened={picking}
          onClose={() => setPicking(false)}
          currentUrl={url}
          onChoose={onChange}
        />
      ) : null}
    </div>
  );
}
