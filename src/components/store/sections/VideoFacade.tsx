'use client';

import { useState } from 'react';
import { IconPlayerPlayFilled } from '@tabler/icons-react';

import { embedUrl, type VideoSource } from '@/lib/storefront-theme/video';

import styles from './Video.module.css';

const NAME = { youtube: 'YouTube', vimeo: 'Vimeo' };

/**
 * A cover and a play button standing in for a player, which is only created on the press.
 *
 * @param props.video - A parsed YouTube or Vimeo video
 * @param props.poster - The merchant's cover image, or empty
 * @param props.title - What the video is, for screen readers
 * @returns The button, then the player
 */
export function VideoFacade({
  video,
  poster,
  title,
}: {
  video: Extract<VideoSource, { id: string }>;
  poster: string;
  title: string;
}) {
  const [playing, setPlaying] = useState(false);

  if (playing) {
    return (
      <iframe
        // Keeps the keyboard where the button was.
        ref={(node) => node?.focus()}
        src={embedUrl(video)}
        title={title}
        allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
        allowFullScreen
        // YouTube refuses to play without knowing which site is embedding it.
        referrerPolicy="strict-origin-when-cross-origin"
      />
    );
  }

  return (
    <button
      type="button"
      className={styles.facade}
      onClick={() => setPlaying(true)}
      aria-label={`Play on ${NAME[video.provider]}: ${title}`}
    >
      {/* Already sized by the image optimizer. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {poster ? <img src={poster} alt="" loading="lazy" /> : null}
      <span className={styles.play}>
        <IconPlayerPlayFilled size={20} aria-hidden="true" />
        <span>Play on {NAME[video.provider]}</span>
      </span>
    </button>
  );
}
