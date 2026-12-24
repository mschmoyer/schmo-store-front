'use client';

import * as React from 'react';

import { Button, Spinner } from '@/components/ui';
import type { SocialPreviewSettings } from '@/lib/social-preview/settings';

import { ChoiceGroup, type ChoiceText } from '../controls/ChoiceGroup';
import { shareText } from '../logic';
import type { SocialPreviewDefaults, SocialPreviewStore } from '../types';
import { useCardRender, type CardRender } from '../useCardRender';
import { CardImage } from './CardImage';
import { ChatFrame, FeedFrame, WorkspaceFrame, type FrameProps } from './frames';
import styles from './preview.module.css';

const PLACES = ['chat', 'workspace', 'feed'] as const;
type Place = (typeof PLACES)[number];

const PLACE_TEXT: Record<Place, ChoiceText> = {
  chat: { label: 'Text message' },
  workspace: { label: 'Team chat' },
  feed: { label: 'Social feed' },
};

const FRAMES: Record<Place, React.ComponentType<FrameProps>> = {
  chat: ChatFrame,
  workspace: WorkspaceFrame,
  feed: FeedFrame,
};

export interface PreviewPaneProps {
  settings: SocialPreviewSettings;
  defaults: SocialPreviewDefaults;
  store: SocialPreviewStore;
}

/**
 * The real card, shown the way each kind of app shows it.
 *
 * @param props - {@link PreviewPaneProps}
 * @returns The preview.
 */
export function PreviewPane({ settings, defaults, store }: PreviewPaneProps): React.ReactElement {
  const [place, setPlace] = React.useState<Place>('chat');
  const card = useCardRender(settings);
  const Frame = FRAMES[place];

  return (
    <section className={styles.pane} aria-label="Preview">
      <ChoiceGroup
        legend="Show the link in"
        hideLegend
        options={PLACES}
        describe={PLACE_TEXT}
        value={place}
        onChange={setPlace}
      />
      <div className={styles.stage}>
        <Frame
          picture={<CardImage card={card} storeName={store.name} />}
          text={shareText(settings, defaults, store)}
          storeName={store.name}
          storeUrl={store.url}
        />
      </div>
      <RenderState card={card} />
    </section>
  );
}

/**
 * How the latest card is going.
 *
 * @param props.card - The render.
 * @returns A quiet line, or the error with a way to try again.
 */
function RenderState({ card }: { card: CardRender }): React.ReactElement {
  return (
    <div className={styles.state}>
      <p role="status">
        {card.status === 'drawing' ? (
          <>
            <Spinner size={14} label={null} /> Drawing your card
          </>
        ) : null}
        {card.status === 'ready' ? 'This is the real picture apps will get.' : null}
        {card.status === 'waiting' ? 'Upload your artwork to see it here.' : null}
      </p>
      {card.status === 'failed' ? (
        <div className={styles.failure} role="alert">
          <p>
            {card.error}
            {card.url ? ' The last one is still shown.' : null}
          </p>
          <Button variant="secondary" size="sm" onClick={card.retry}>
            Try again
          </Button>
        </div>
      ) : null}
    </div>
  );
}
