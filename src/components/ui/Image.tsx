/**
 * The only way this app renders an image through Next.
 *
 * The optimizer is a public endpoint that fetches whatever address it is given, so `next.config.ts`
 * allows it no outside hosts: with any host allowed, anyone could download through this server.
 * Merchants' pictures live on hosts nobody can list, so those are sent to the browser as they are, and
 * everything of ours still goes through the optimizer. ESLint refuses a direct `next/image` import,
 * because an outside address given to that one is a broken picture.
 */

import NextImage, { getImageProps as nextImageProps, type ImageProps } from 'next/image';

export type { ImageProps };

/**
 * Whether an address must reach the browser unchanged: another host's, or a local path with a query,
 * which the optimizer refuses.
 *
 * @param src - What was asked for.
 * @returns True to skip the optimizer.
 */
export function skipsOptimizer(src: ImageProps['src']): boolean {
  if (typeof src !== 'string') return false;
  return /^https?:\/\//i.test(src.trim()) || (src.startsWith('/') && src.includes('?'));
}

/**
 * `next/image`, safe for a merchant's address.
 *
 * @param props - As for `next/image`.
 * @returns The image.
 */
export default function Image(props: ImageProps) {
  return <NextImage {...props} unoptimized={props.unoptimized || skipsOptimizer(props.src)} />;
}

/**
 * `getImageProps` from `next/image`, safe for a merchant's address.
 *
 * @param props - As for `next/image`.
 * @returns The attributes for an `img`.
 */
export function getImageProps(props: ImageProps) {
  return nextImageProps({ ...props, unoptimized: props.unoptimized || skipsOptimizer(props.src) });
}
