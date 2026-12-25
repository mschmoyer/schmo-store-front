import { createHash } from 'node:crypto';

import type { BlogPostRecord, ShareProduct } from '@/app/store/_lib/queries';
import type { ProductRecord, StoreRecord } from '@/app/store/_lib/types';
import { imageSrc, str } from '@/app/store/_lib/settings';
import {
  CONTRAST_TEXT,
  contrastRatio,
  deriveTokens,
  getSectionDefinition,
  isSampleHeroCopy,
  mix,
  PRESET_LIST,
  RADIUS_PX,
  shopLogo,
  shopTitle,
  type FontId,
  type HeadingCase,
  type ResolvedTheme,
  type Section,
} from '@/lib/storefront-theme';

import { SOCIAL_LIMITS, type SocialPreviewSettings } from './settings';

/**
 * Deciding what a share card says and shows. No I/O, so every rule here is testable without drawing.
 */

/** Raise it when the drawing changes: cards are cached by their content, which would not have changed. */
const CARD_REVISION = 1;

/** Everything about a store that its card can draw on. */
export interface ShareContext {
  store: StoreRecord;
  theme: ResolvedTheme;
  sections: Section[];
  settings: SocialPreviewSettings;
  products: ShareProduct[];
}

export type CardLayout = 'photo' | 'products' | 'poster';

export interface CardPalette {
  ground: string;
  text: string;
  muted: string;
  /** The block behind the initial on a poster, and the strip along the bottom edge. */
  accent: string;
  onAccent: string;
  /** Behind pictures with transparency, and behind a logo that is off the page colour. */
  raised: string;
}

/** Something in a store with a link of its own: a product or a post. */
export interface SharedItem {
  name: string;
  /** One line about it. Empty when there is none. */
  summary: string | null;
  imageUrl: string | null;
}

/** What to draw. Image fields are references, not bytes. */
export interface CardContent {
  /** Finished artwork, which replaces everything else when it can be loaded. */
  artwork: string | null;
  artworkFit: SocialPreviewSettings['uploadedFit'];
  layout: CardLayout;
  /** The store's name above a product's or a post's. Empty on a store card, where the name is the headline. */
  eyebrow: string;
  headline: string;
  tagline: string;
  logo: string | null;
  /** The logo was drawn for the page colour, so anywhere else it needs that colour behind it. */
  logoOnPlate: boolean;
  /** One picture for `photo`, up to three for `products`. */
  images: string[];
  imageFocus: SocialPreviewSettings['imageFocus'];
  palette: CardPalette;
  headingFont: FontId;
  headingCase: HeadingCase;
  headingTracking: number;
  radius: number;
}

/**
 * Every line of hero copy we ship now. `isSampleHeroCopy` knows the ones we used to.
 *
 * Ours, not the merchant's, so it never goes on their card. All presets and not only the active one:
 * a store that has changed preset can still hold the last one's words.
 */
const STARTER_COPY = new Set(
  [
    getSectionDefinition('hero')?.defaultSettings,
    ...PRESET_LIST.map((preset) => preset.sections.find((section) => section.type === 'hero')?.settings),
  ].flatMap((settings) => (settings ? [str(settings, 'heading'), str(settings, 'subheading')] : [])),
);

/** What a card uses where the merchant has not chosen. Shown as placeholders in the editor. */
export interface ShareDefaults {
  headline: string;
  tagline: string;
  image: string;
  logo: string;
  shareTitle: string;
  shareDescription: string;
}

/**
 * Tidy text for a card or a tag: one line, and never a starter prompt the merchant has not filled in.
 *
 * @param value - Any copy.
 * @param max - Longest result.
 * @returns The text, cut at a word where it can be.
 */
export function shareLine(value: string | null | undefined, max: number): string {
  const line = (value ?? '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (line.length <= max) return line;
  const cut = line.slice(0, max - 1);
  // One character more, so that a cut landing on the end of a word keeps the word.
  const space = line.slice(0, max).lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–—-]+$/, '')}…`;
}

/**
 * The logo the storefront's header shows, or the one from before the theme had its own.
 *
 * @param context - The store.
 * @returns Its address, or the empty string.
 */
function storeLogo({ store, theme }: Pick<ShareContext, 'store' | 'theme'>): string {
  return shopLogo(theme) || store.logoUrl || '';
}

/**
 * What the card and its text say when the merchant has not chosen, taken from the storefront itself.
 *
 * Words and picture come from the hero section and then from store settings, the order the home page
 * uses, so the link and the page open the same way.
 *
 * @param context - The store.
 * @returns The defaults.
 */
export function shareDefaults({
  store,
  theme,
  sections,
}: Pick<ShareContext, 'store' | 'theme' | 'sections'>): ShareDefaults {
  const hero = sections.find((section) => section.type === 'hero' && section.enabled)?.settings ?? {};
  const own = (key: 'heading' | 'subheading'): string => {
    const value = str(hero, key).trim();
    return STARTER_COPY.has(value) || isSampleHeroCopy(theme.preset, key, value) ? '' : value;
  };
  const heading = own('heading') || store.heroTitle;
  const subheading = own('subheading') || store.heroDescription;
  const first = (max: number, ...options: (string | null)[]): string =>
    options.map((option) => shareLine(option, max)).find(Boolean) ?? '';

  return {
    headline: store.storeName,
    tagline: first(SOCIAL_LIMITS.tagline, heading, store.storeDescription, subheading),
    image: imageSrc(hero, 'image') || store.heroImageUrl || '',
    logo: storeLogo({ store, theme }),
    shareTitle: shopTitle(theme, store.metaTitle || store.storeName),
    shareDescription: first(
      SOCIAL_LIMITS.shareDescription,
      store.metaDescription,
      store.storeDescription,
      subheading,
      heading,
      `Shop ${store.storeName}.`,
    ),
  };
}

/**
 * The photograph a card can use.
 *
 * The merchant's own only when they chose the photo layout: a picture kept from an earlier choice would
 * otherwise steer a card that says it chooses for them.
 *
 * @param context - The store and its settings.
 * @returns Its address, or the empty string.
 */
export function sharePhoto(context: Omit<ShareContext, 'products'>): string {
  const { layout, image } = context.settings;
  return (layout === 'photo' && image) || shareDefaults(context).image;
}

/**
 * The words beside a store's card.
 *
 * @param context - The store and its settings.
 * @returns The title and description.
 */
export function storeShareText(context: ShareContext): { title: string; description: string } {
  const defaults = shareDefaults(context);
  return {
    title: context.settings.shareTitle || defaults.shareTitle,
    description: context.settings.shareDescription || defaults.shareDescription,
  };
}

/**
 * The card's colours, from the store's own theme.
 *
 * @param theme - The published theme.
 * @param ground - Page colour or brand colour.
 * @returns A palette whose text is readable on its ground.
 */
function cardPalette(theme: ResolvedTheme, ground: SocialPreviewSettings['ground']): CardPalette {
  const tokens = deriveTokens(theme);
  if (ground === 'brand') {
    const softer = mix(tokens.onBrand, tokens.brand, 0.18);
    return {
      ground: tokens.brand,
      text: tokens.onBrand,
      // On a mid-tone brand there is no room for a second, quieter colour.
      muted: contrastRatio(softer, tokens.brand) >= CONTRAST_TEXT ? softer : tokens.onBrand,
      accent: tokens.surface,
      onAccent: tokens.text,
      raised: tokens.surface,
    };
  }
  return {
    ground: tokens.surface,
    text: tokens.text,
    muted: tokens.textMuted,
    accent: tokens.brand,
    onAccent: tokens.onBrand,
    raised: tokens.surfaceRaised,
  };
}

/** The parts of a card that come from the theme and never from what is being shared. */
function cardStyle({ theme, settings }: ShareContext): Pick<
  CardContent,
  'palette' | 'headingFont' | 'headingCase' | 'headingTracking' | 'radius' | 'logoOnPlate'
> {
  return {
    palette: cardPalette(theme, settings.ground),
    headingFont: theme.typography.headingFont,
    headingCase: theme.typography.headingCase,
    headingTracking: theme.typography.headingTracking,
    radius: Math.min(RADIUS_PX[theme.shape.radius], 28),
    logoOnPlate: settings.ground === 'brand',
  };
}

/**
 * The card for a whole store.
 *
 * Left to choose, it shows products once there are two: what a shop sells tells a friend more than its
 * mood does. One product would pass for a product's own card, so the photograph goes first then. A
 * requested layout with nothing to show falls back to the next one that has something, because an empty
 * frame is worse than a different design.
 *
 * @param context - The store and its settings.
 * @returns What to draw.
 */
export function storeCardContent(context: ShareContext): CardContent {
  const { settings, products } = context;
  const defaults = shareDefaults(context);
  const photo = sharePhoto(context);

  const order: CardLayout[] =
    settings.layout === 'poster'
      ? ['poster']
      : settings.layout === 'products'
        ? ['products', 'photo', 'poster']
        : settings.layout === 'auto' && products.length > 1
          ? ['products']
          : ['photo', 'products', 'poster'];
  const has: Record<CardLayout, boolean> = {
    photo: photo !== '',
    products: products.length > 0,
    poster: true,
  };
  const layout = order.find((option) => has[option]) ?? 'poster';

  return {
    ...cardStyle(context),
    artwork: settings.source === 'uploaded' && settings.uploadedImage ? settings.uploadedImage : null,
    artworkFit: settings.uploadedFit,
    layout,
    eyebrow: '',
    headline: settings.headline || defaults.headline,
    tagline: settings.tagline || defaults.tagline,
    logo: settings.logo || defaults.logo || null,
    images:
      layout === 'photo' ? [photo] : layout === 'products' ? products.map((item) => item.imageUrl) : [],
    imageFocus: settings.imageFocus,
  };
}

/**
 * The card for one product or post: its picture and name, in the store's look.
 *
 * No price on a product. A platform keeps a card for weeks, and a price that has since changed would be
 * a claim the merchant never made.
 *
 * @param context - The store and its settings.
 * @param item - What is being shared.
 * @returns What to draw.
 */
export function itemCardContent(context: ShareContext, item: SharedItem): CardContent {
  return {
    ...cardStyle(context),
    artwork: null,
    artworkFit: 'cover',
    layout: item.imageUrl ? 'products' : 'poster',
    eyebrow: context.store.storeName,
    headline: shareLine(item.name, 90),
    // A long name needs the room, and the summary is in the text beside the card anyway.
    tagline: item.name.length > 36 ? '' : shareLine(item.summary, 70),
    logo: context.settings.logo || storeLogo(context) || null,
    images: item.imageUrl ? [item.imageUrl] : [],
    imageFocus: 'center',
  };
}

/**
 * A short fingerprint of a card, for its URL.
 *
 * Platforms cache a picture by address and rarely look again, so the address has to change whenever the
 * picture would.
 *
 * @param content - What will be drawn.
 * @returns Twelve hex characters.
 */
export function cardVersion(content: CardContent): string {
  return createHash('sha256')
    .update(JSON.stringify([CARD_REVISION, content]))
    .digest('hex')
    .slice(0, 12);
}

/**
 * A product, as something to share.
 *
 * @param product - The product.
 * @returns What its card shows.
 */
export function sharedProduct(
  product: Pick<ProductRecord, 'name' | 'shortDescription' | 'featuredImageUrl'>,
): SharedItem {
  return {
    name: product.name,
    summary: product.shortDescription,
    imageUrl: product.featuredImageUrl,
  };
}

/**
 * A post, as something to share.
 *
 * @param post - The post.
 * @returns What its card shows.
 */
export function sharedPost(post: Pick<BlogPostRecord, 'title' | 'excerpt' | 'featuredImageUrl'>): SharedItem {
  return { name: post.title, summary: post.excerpt, imageUrl: post.featuredImageUrl };
}
