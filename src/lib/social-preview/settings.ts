import { z } from 'zod';

/**
 * What a merchant may choose about the card shown when their store's link is shared.
 *
 * Every field has a "decide for me" value, and that is the default: a store that has never opened the
 * setting still gets a card built from its own logo, colours, hero and products. Safe to import from the
 * browser.
 */

/** The `store_config.config_key` these are stored under, as JSON. */
export const SOCIAL_PREVIEW_KEY = 'social_preview';

/** The size every platform crops from. 1.91:1. */
export const SOCIAL_CARD = { width: 1200, height: 630 } as const;

export const SOCIAL_SOURCES = ['generated', 'uploaded'] as const;
/** `auto` picks from what the store has: two or more products, then a photograph, then type alone. */
export const SOCIAL_LAYOUTS = ['auto', 'photo', 'products', 'poster'] as const;
/** The card's colour: the store's page colour, or its brand colour. */
export const SOCIAL_GROUNDS = ['surface', 'brand'] as const;
export const SOCIAL_FITS = ['cover', 'contain'] as const;
export const SOCIAL_FOCUSES = ['center', 'top', 'bottom', 'left', 'right'] as const;

/** Most products a card can show. */
export const SOCIAL_MAX_PRODUCTS = 3;

/** Longest text each field takes. Past these a platform cuts it off, or the card cannot fit it. */
export const SOCIAL_LIMITS = {
  headline: 60,
  tagline: 120,
  shareTitle: 100,
  shareDescription: 200,
} as const;

/** An image reference: empty, a path on this site, or an https URL. */
const imageRef = z
  .string()
  .trim()
  .max(2000)
  .refine((value) => value === '' || /^\/(?!\/)/.test(value) || /^https:\/\//i.test(value), {
    message: 'Use an uploaded image or an https:// link.',
  });

const text = (max: number) => z.string().trim().max(max);

/** The stored shape. Strict on the way in; {@link parseSocialPreviewSettings} is lenient on the way out. */
export const socialPreviewSchema = z.object({
  /** `uploaded` shows the merchant's finished artwork and ignores every setting that composes a card. */
  source: z.enum(SOCIAL_SOURCES),
  uploadedImage: imageRef,
  /** Artwork that is not 1.91:1 is either cropped to fill or shown whole on the ground colour. */
  uploadedFit: z.enum(SOCIAL_FITS),
  layout: z.enum(SOCIAL_LAYOUTS),
  ground: z.enum(SOCIAL_GROUNDS),
  /** Empty means the store's name. */
  headline: text(SOCIAL_LIMITS.headline),
  /** Empty means the hero line, then the store's description. */
  tagline: text(SOCIAL_LIMITS.tagline),
  /** For the photo layout alone. Empty means the store's hero image. */
  image: imageRef,
  imageFocus: z.enum(SOCIAL_FOCUSES),
  /** Empty means the store's logo. */
  logo: imageRef,
  /** For the products layout alone. Empty means featured products, then the newest. */
  productIds: z.array(z.uuid()).max(SOCIAL_MAX_PRODUCTS),
  /** The text beside the card. Empty means the page's search title and description. */
  shareTitle: text(SOCIAL_LIMITS.shareTitle),
  shareDescription: text(SOCIAL_LIMITS.shareDescription),
});

export type SocialPreviewSettings = z.infer<typeof socialPreviewSchema>;

/** Everything on "decide for me". */
export const DEFAULT_SOCIAL_PREVIEW: SocialPreviewSettings = {
  source: 'generated',
  uploadedImage: '',
  uploadedFit: 'cover',
  layout: 'auto',
  ground: 'surface',
  headline: '',
  tagline: '',
  image: '',
  imageFocus: 'center',
  logo: '',
  productIds: [],
  shareTitle: '',
  shareDescription: '',
};

/**
 * Read stored settings, keeping each field that is valid and defaulting each one that is not.
 *
 * Per field, so that one bad value cannot throw away the rest of a merchant's choices.
 *
 * @param raw - The stored JSON text, or an already-parsed value.
 * @returns Complete settings. Never throws.
 */
export function parseSocialPreviewSettings(raw: unknown): SocialPreviewSettings {
  let value = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw);
    } catch {
      value = null;
    }
  }
  if (!value || typeof value !== 'object') return { ...DEFAULT_SOCIAL_PREVIEW };

  const stored = value as Record<string, unknown>;
  const kept = Object.entries(socialPreviewSchema.shape).flatMap(([key, field]) => {
    const parsed = field.safeParse(stored[key]);
    return parsed.success ? [[key, parsed.data]] : [];
  });
  return { ...DEFAULT_SOCIAL_PREVIEW, ...Object.fromEntries(kept) };
}
