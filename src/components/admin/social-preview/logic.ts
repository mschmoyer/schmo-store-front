/** The editor's decisions, kept apart from React so they can be tested on their own. */

import {
  DEFAULT_SOCIAL_PREVIEW,
  SOCIAL_CARD,
  type SocialPreviewSettings,
} from '@/lib/social-preview/settings';

import type {
  FieldErrors,
  PictureSize,
  SettingName,
  SocialPreviewDefaults,
  SocialPreviewStore,
} from './types';

/** How far from the card's shape artwork may be before it is worth a warning. 16:9 is within it. */
const SHAPE_TOLERANCE = 0.12;

/**
 * Settings as the server will store them: text trimmed, keys in one order.
 *
 * @param settings - Settings from the form or the server.
 * @returns A copy that can be compared as JSON.
 */
function tidy(settings: SocialPreviewSettings): SocialPreviewSettings {
  const names = Object.keys(DEFAULT_SOCIAL_PREVIEW) as SettingName[];
  return Object.fromEntries(
    names.map((name) => {
      const value = settings[name];
      return [name, typeof value === 'string' ? value.trim() : value];
    }),
  ) as SocialPreviewSettings;
}

/**
 * Whether two sets of settings would be stored the same.
 *
 * @param a - One set.
 * @param b - The other.
 * @returns True when saving one over the other would change nothing.
 */
export function sameSettings(a: SocialPreviewSettings, b: SocialPreviewSettings): boolean {
  return JSON.stringify(tidy(a)) === JSON.stringify(tidy(b));
}

/**
 * The request that draws a card.
 *
 * The text beside the card is blanked because it is not on the card. Otherwise typing a title would
 * redraw an identical picture and use up the render limit.
 *
 * @param settings - The form's settings.
 * @returns The JSON body. Equal strings draw equal cards. Null while there is no artwork to show yet.
 */
export function cardRequest(settings: SocialPreviewSettings): string | null {
  if (settings.source === 'uploaded' && !settings.uploadedImage) return null;
  return JSON.stringify({ ...tidy(settings), shareTitle: '', shareDescription: '' });
}

/**
 * Which settings change anything, given the current choices.
 *
 * @param settings - The form's settings.
 * @returns The settings worth showing a control for. The rest keep their stored values.
 */
export function visibleSettings(settings: SocialPreviewSettings): ReadonlySet<SettingName> {
  const always: SettingName[] = ['source', 'shareTitle', 'shareDescription'];

  if (settings.source === 'uploaded') {
    if (!settings.uploadedImage) return new Set([...always, 'uploadedImage']);
    /* Artwork shown whole sits on the ground colour. Cropped artwork covers it. */
    const placement: SettingName = settings.uploadedFit === 'cover' ? 'imageFocus' : 'ground';
    return new Set([...always, 'uploadedImage', 'uploadedFit', placement]);
  }

  const designed: SettingName[] = [...always, 'layout', 'ground', 'headline', 'tagline', 'logo'];
  if (settings.layout === 'photo') designed.push('image', 'imageFocus');
  if (settings.layout === 'products') designed.push('productIds');
  return new Set(designed);
}

/**
 * Refused settings whose controls are not on screen, so their messages have nowhere else to go.
 *
 * @param settings - The form's settings.
 * @param errors - The messages the server sent.
 * @returns The messages with no visible field.
 */
export function hiddenErrors(settings: SocialPreviewSettings, errors: FieldErrors): string[] {
  const visible = visibleSettings(settings);
  return (Object.keys(errors) as SettingName[]).flatMap((name) => {
    const message = errors[name];
    return message && !visible.has(name) ? [message] : [];
  });
}

/**
 * What a merchant should know about the size and shape of their artwork.
 *
 * @param size - The picture's size.
 * @param fit - Whether it will be cropped or shown whole.
 * @returns Plain sentences, none when the picture is right.
 */
export function artworkWarnings(
  size: PictureSize,
  fit: SocialPreviewSettings['uploadedFit'],
): string[] {
  const warnings: string[] = [];
  if (size.width < SOCIAL_CARD.width) {
    warnings.push(
      `This picture is ${size.width} px wide, so it may look blurry. Use one at least ${SOCIAL_CARD.width} px wide.`,
    );
  }

  const shape = size.width / size.height / (SOCIAL_CARD.width / SOCIAL_CARD.height);
  if (Math.abs(shape - 1) > SHAPE_TOLERANCE) {
    const taller = shape < 1;
    const effect =
      fit === 'cover'
        ? `The ${taller ? 'top and bottom' : 'sides'} will be cut off.`
        : `There will be empty space ${taller ? 'at the sides' : 'above and below'}.`;
    warnings.push(`This picture is ${taller ? 'taller' : 'wider'} than the card. ${effect}`);
  }
  return warnings;
}

/** The words an app prints beside the card. */
export interface ShareText {
  title: string;
  description: string;
  /** The site's address as apps shorten it, such as `rebelshops.com`. */
  domain: string;
}

/**
 * The words beside the card, with the store's own wherever a setting is empty.
 *
 * @param settings - The form's settings.
 * @param defaults - What the store uses for empty settings.
 * @param store - The store.
 * @returns The title, description and domain.
 */
export function shareText(
  settings: SocialPreviewSettings,
  defaults: SocialPreviewDefaults,
  store: SocialPreviewStore,
): ShareText {
  return {
    title: settings.shareTitle.trim() || defaults.shareTitle || store.name,
    description: settings.shareDescription.trim() || defaults.shareDescription || '',
    domain: domainOf(store.url),
  };
}

/**
 * An address without its scheme, `www.` or path.
 *
 * @param url - The store's address.
 * @returns The host, or the input when it is not a full URL.
 */
function domainOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
}
