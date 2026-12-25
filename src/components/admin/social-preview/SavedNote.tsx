'use client';

import * as React from 'react';
import { IconCheck, IconLink, IconX } from '@tabler/icons-react';

import { Button } from '@/components/ui';

import styles from './SocialPreview.module.css';

/** Pages where anyone can make a network fetch a link's preview again. */
const REFRESHERS = [
  { name: "Facebook's Sharing Debugger", href: 'https://developers.facebook.com/tools/debug/' },
  { name: "LinkedIn's Post Inspector", href: 'https://www.linkedin.com/post-inspector/' },
];

export interface SavedNoteProps {
  storeUrl: string;
  onDismiss: () => void;
}

/**
 * Why a link already shared can still show the old picture, and what to do about it.
 *
 * @param props - {@link SavedNoteProps}
 * @returns The note.
 */
export function SavedNote({ storeUrl, onDismiss }: SavedNoteProps): React.ReactElement {
  const [copy, setCopy] = React.useState<'idle' | 'copied' | 'failed'>('idle');

  const copyLink = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(storeUrl);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };

  return (
    <div className={styles.savedNote}>
      <div className={styles.savedText}>
        <p>
          Apps that already showed this link keep the old picture until they look again. To hurry
          them, paste your link into{' '}
          {REFRESHERS.map(({ name, href }, at) => (
            <React.Fragment key={href}>
              {at > 0 ? ' or ' : null}
              <a href={href} target="_blank" rel="noreferrer">
                {name}
              </a>
            </React.Fragment>
          ))}
          .
        </p>
        <Button
          variant="secondary"
          size="sm"
          leftIcon={copy === 'copied' ? <IconCheck size={14} /> : <IconLink size={14} />}
          onClick={() => void copyLink()}
        >
          <span aria-live="polite">{copy === 'copied' ? 'Copied' : 'Copy store link'}</span>
        </Button>
        {copy === 'failed' ? (
          <p role="alert">Your browser blocked the copy. Your link is {storeUrl}</p>
        ) : null}
      </div>
      <Button variant="ghost" size="sm" iconOnly aria-label="Dismiss" onClick={onDismiss}>
        <IconX size={16} aria-hidden="true" />
      </Button>
    </div>
  );
}
