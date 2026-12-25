import * as React from 'react';
import { IconUser } from '@tabler/icons-react';

import type { ShareText } from '../logic';
import styles from './preview.module.css';

export interface FrameProps {
  /** The card's picture. */
  picture: React.ReactNode;
  text: ShareText;
  storeName: string;
  storeUrl: string;
}

/**
 * A link sent in a phone's messages: picture over title and domain, no description.
 *
 * @param props - {@link FrameProps}
 * @returns The conversation.
 */
export function ChatFrame({ picture, text }: FrameProps): React.ReactElement {
  return (
    <div className={styles.chat}>
      <p className={styles.chatIncoming}>What was that shop called?</p>
      <div className={styles.chatCard}>
        {picture}
        <div className={styles.chatText}>
          <p className={styles.title}>{text.title}</p>
          <p className={styles.meta}>{text.domain}</p>
        </div>
      </div>
    </div>
  );
}

/**
 * A link posted in a workspace: words first, behind a coloured bar, then the picture.
 *
 * @param props - {@link FrameProps}
 * @returns The message.
 */
export function WorkspaceFrame({
  picture,
  text,
  storeName,
  storeUrl,
}: FrameProps): React.ReactElement {
  return (
    <div className={styles.workspace}>
      <span className={styles.avatarSquare}>
        <IconUser size={20} aria-hidden="true" />
      </span>
      <div className={styles.workspaceBody}>
        <p className={styles.sender}>
          Alex <span className={styles.meta}>9:41</span>
        </p>
        <p className={styles.link}>{storeUrl}</p>
        <div className={styles.unfurl}>
          <p className={styles.siteName}>{storeName}</p>
          <p className={styles.unfurlTitle}>{text.title}</p>
          <p className={styles.description}>{text.description}</p>
          {picture}
        </div>
      </div>
    </div>
  );
}

/**
 * A link shared in a feed: the picture edge to edge, with a strip of words under it.
 *
 * @param props - {@link FrameProps}
 * @returns The post.
 */
export function FeedFrame({ picture, text }: FrameProps): React.ReactElement {
  return (
    <div className={styles.feed}>
      <div className={styles.feedHead}>
        <span className={styles.avatarRound}>
          <IconUser size={20} aria-hidden="true" />
        </span>
        <div>
          <p className={styles.sender}>Alex</p>
          <p className={styles.meta}>2 min</p>
        </div>
      </div>
      {picture}
      <div className={styles.feedText}>
        <p className={styles.feedDomain}>{text.domain}</p>
        <p className={styles.title}>{text.title}</p>
        <p className={styles.oneLine}>{text.description}</p>
      </div>
    </div>
  );
}
