import { getImageProps } from 'next/image';

import { imageSrc, pick, str } from '@/app/store/_lib/settings';
import { parseVideoLink } from '@/lib/storefront-theme/video';

import { cx } from '../ui';
import { Placeholder } from './Placeholder';
import { SectionBand } from './SectionBand';
import type { SectionProps } from './types';
import { VideoFacade } from './VideoFacade';
import styles from './Video.module.css';

/**
 * One video, from YouTube, Vimeo or a file.
 *
 * A YouTube or Vimeo player is not loaded until the shopper presses play, so neither learns of a
 * visit, or sets a cookie, before being asked for.
 *
 * @param props - {@link SectionProps}
 * @returns The band, or null when there is no playable link
 */
export function Video({ section, ctx }: SectionProps) {
  const { settings } = section;
  const video = parseVideoLink(settings.videoUrl);
  if (!video && !ctx.isPreview) return null;

  const heading = str(settings, 'heading');
  const caption = str(settings, 'caption');
  const poster = imageSrc(settings, 'poster');
  const shape = pick(settings, 'shape', ['wide', 'square', 'tall'] as const, 'wide');
  const title = caption || heading || 'Video';
  const cover = poster
    ? getImageProps({
        src: poster,
        alt: '',
        width: 960,
        height: 540,
        unoptimized: poster.startsWith('/') && poster.includes('?'),
      }).props.src
    : '';

  let player;
  if (!video) {
    player = <Placeholder kind="video" label="Paste a YouTube, Vimeo or video file link" />;
  } else if (video.provider === 'file') {
    player = (
      // Merchants have nowhere to upload captions yet, so there is no track to offer.
      <video controls preload="none" playsInline poster={cover || undefined} aria-label={title}>
        <source src={video.src} type={video.mime} />
        <a href={video.src}>Download the video</a>
      </video>
    );
  } else {
    player = <VideoFacade video={video} poster={cover} title={title} />;
  }

  return (
    <SectionBand section={section} ctx={ctx} title={{ heading, align: 'center' }}>
      <figure className={cx(styles.figure, styles[shape])}>
        <div className={styles.frame}>{player}</div>
        {caption ? <figcaption className={styles.caption}>{caption}</figcaption> : null}
      </figure>
    </SectionBand>
  );
}
