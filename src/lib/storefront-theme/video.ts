/**
 * Turns a merchant's video link into something safe to play.
 *
 * The link is never put in an `iframe` as written: only an id that matched an exact pattern on an
 * exact host survives, and the player address is built from it here.
 */

/** A video the storefront can play. */
export type VideoSource =
  | { provider: 'youtube'; id: string }
  | { provider: 'vimeo'; id: string; hash?: string }
  | { provider: 'file'; src: string; mime: 'video/mp4' | 'video/webm' };

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);
const VIMEO_HOSTS = new Set(['vimeo.com', 'www.vimeo.com']);
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_HASH = /^[0-9a-f]{6,32}$/;

/** A YouTube id from a parsed address, or null. */
function youtubeId(url: URL): string | null {
  if (url.hostname === 'youtu.be') {
    return /^\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
  }
  if (!YOUTUBE_HOSTS.has(url.hostname)) return null;
  if (url.pathname === '/watch') {
    const ids = url.searchParams.getAll('v');
    return ids.length === 1 && YOUTUBE_ID.test(ids[0]) ? ids[0] : null;
  }
  return /^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{11})\/?$/.exec(url.pathname)?.[1] ?? null;
}

/** A Vimeo video from a parsed address, or null. */
function vimeoVideo(url: URL): VideoSource | null {
  let match: RegExpExecArray | null = null;
  if (VIMEO_HOSTS.has(url.hostname)) {
    match = /^\/(\d{1,12})(?:\/([0-9a-f]{6,32}))?\/?$/.exec(url.pathname);
  } else if (url.hostname === 'player.vimeo.com') {
    match = /^\/video\/(\d{1,12})\/?$/.exec(url.pathname);
  }
  if (!match) return null;
  // Unlisted videos carry a second key, in the path or as `?h=`.
  const hash = match[2] ?? url.searchParams.get('h') ?? '';
  return { provider: 'vimeo', id: match[1], ...(VIMEO_HASH.test(hash) ? { hash } : {}) };
}

/**
 * Read a video link. Only `https` is accepted.
 *
 * @param input - What the merchant pasted
 * @returns The video, or null for anything that is not one of the supported kinds
 */
export function parseVideoLink(input: unknown): VideoSource | null {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  // `URL` quietly repairs backslashes, tabs and newlines, so refuse them before it can.
  if (raw.length > 2048 || !/^https:\/\//i.test(raw) || /[\\\s\u0000-\u001f"<>]/.test(raw)) {
    return null;
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port) return null;

  const youtube = youtubeId(url);
  if (youtube) return { provider: 'youtube', id: youtube };
  const vimeo = vimeoVideo(url);
  if (vimeo) return vimeo;

  const extension = /\.(mp4|webm)$/i.exec(url.pathname)?.[1]?.toLowerCase();
  if (!extension) return null;
  return { provider: 'file', src: url.href, mime: extension === 'mp4' ? 'video/mp4' : 'video/webm' };
}

/**
 * The player to load once a shopper has pressed play.
 *
 * @param video - A provider video from {@link parseVideoLink}
 * @returns The embed address, starting at once because the press asked for it
 */
export function embedUrl(video: Extract<VideoSource, { id: string }>): string {
  if (video.provider === 'youtube') {
    return `https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&rel=0&playsinline=1`;
  }
  const hash = video.hash ? `&h=${video.hash}` : '';
  return `https://player.vimeo.com/video/${video.id}?autoplay=1&dnt=1${hash}`;
}
