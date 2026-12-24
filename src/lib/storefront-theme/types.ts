/**
 * Canonical types for the storefront theme contract.
 *
 * See `docs/storefront-theme-spec.md` sections 2 and 8. This module is the
 * single source of truth for the shape of a merchant theme; the customizer, the
 * renderer and the API all import from here.
 *
 * Two flavours of every object exist:
 *  - `StorefrontTheme` / `Section`: the fully-populated shape.
 *  - `StorefrontThemeInput`: the wire shape, where **every field is optional**
 *    so a partial patch is always valid and always deep-mergeable.
 */

import { z } from 'zod';

import { storeNavigationSchema } from './navigation';

/* ------------------------------------------------------------------ *
 * Fonts
 * ------------------------------------------------------------------ */

/** Ids of the curated Google fonts merchants may choose from (spec section 5). */
export const FONT_IDS = [
  'inter',
  'space-grotesk',
  'manrope',
  'dm-sans',
  'plus-jakarta',
  'outfit',
  'playfair-display',
  'fraunces',
  'instrument-serif',
  'lora',
  'bricolage-grotesque',
  'archivo',
  'jetbrains-mono',
  'ibm-plex-mono',
  'bebas-neue',
  'caveat',
  'permanent-marker',
] as const;

export type FontId = (typeof FONT_IDS)[number];

/* ------------------------------------------------------------------ *
 * Theme
 * ------------------------------------------------------------------ */

export type ColorScheme = 'light' | 'dark';
export type TypeScale = 'compact' | 'default' | 'spacious';
export type HeadingWeight = 500 | 600 | 700 | 800;
export type HeadingCase = 'none' | 'uppercase';
export type RadiusStyle = 'square' | 'soft' | 'rounded' | 'pill';
export type BorderWidth = 0 | 1 | 2;
export type ShadowStyle = 'none' | 'subtle' | 'lifted';
export type Density = 'compact' | 'default' | 'roomy';
export type ButtonStyle = 'solid' | 'outline' | 'soft';
export type ImageRatio = 'square' | 'portrait' | 'landscape' | 'wide';
export type ImageFit = 'cover' | 'contain';
export type CardAlign = 'left' | 'center';
export type CardHoverEffect = 'none' | 'lift' | 'zoom' | 'swap';
export type HeaderLayout = 'logo-left' | 'logo-center' | 'logo-left-nav-below';
export type FooterLayout = 'columns' | 'minimal';
export type RuleStyle = 'solid' | 'dashed' | 'dotted';

/**
 * A coloured ground that carries its own inks.
 *
 * `card` and `brand` come from the palette; `one` and `two` are the merchant's own. Everything
 * drawn on a surface reads the same `--st-*` tokens as the page, re-derived for that ground, so a
 * component never needs to know which one it is on. See `surfaces.ts`.
 */
export const SURFACE_IDS = ['card', 'brand', 'one', 'two'] as const;
export type SurfaceId = (typeof SURFACE_IDS)[number];
/** A surface, or `page` for no surface of its own. */
export type GroundId = 'page' | SurfaceId;

export const CARD_STYLES = ['theme', 'flat', 'outline', 'raised', 'paper', 'ticket'] as const;
export type CardStyle = (typeof CARD_STYLES)[number];
export const CARD_DECORATIONS = ['none', 'tape', 'pin', 'corners'] as const;
export type CardDecoration = (typeof CARD_DECORATIONS)[number];
export const CARD_TILTS = ['none', 'slight'] as const;
export type CardTilt = (typeof CARD_TILTS)[number];
export const IMAGE_FRAMES = ['none', 'line', 'mat', 'duotone'] as const;
export type ImageFrame = (typeof IMAGE_FRAMES)[number];
export const BADGE_STYLES = ['pill', 'stamp', 'tag'] as const;
export type BadgeStyle = (typeof BADGE_STYLES)[number];

export interface ThemeBrand {
  /** Merchant's primary/accent color. */
  color: string;
  /** Ink that sits on the brand color. Auto-derived for contrast when omitted. */
  colorOnBrand?: string;
  /** Page ground. */
  surface: string;
  /** Card ground. */
  surfaceRaised: string;
  text: string;
  textMuted: string;
  border: string;
  success: string;
  warning: string;
  danger: string;
  /** Drives derived shadows and overlays. */
  scheme: ColorScheme;
}

export interface ThemeTypography {
  headingFont: FontId;
  bodyFont: FontId;
  /** Multiplies the type ramp. */
  scale: TypeScale;
  headingWeight: HeadingWeight;
  headingCase: HeadingCase;
  /** Letter-spacing in em, -0.04..0.04. */
  headingTracking: number;
  /** Small labels: eyebrows, badges, menus, buttons, prices. `body` follows the body font. */
  labelFont?: FontId | 'body';
  /** Capitals for menu links. Eyebrows and headings of lists are always in capitals. */
  labelCase?: 'none' | 'uppercase';
  /** The one expressive line: hero taglines and product summaries. */
  accentFont?: FontId | 'body';
}

export interface ThemeShape {
  /** 0 / 8 / 16 / 999 px on cards and buttons. */
  radius: RadiusStyle;
  borderWidth: BorderWidth;
  shadow: ShadowStyle;
  /** Spacing multiplier 0.85 / 1 / 1.2. */
  density: Density;
  /** How dividing lines are drawn. */
  rules?: RuleStyle;
}

export interface ThemeButtons {
  style: ButtonStyle;
  uppercase: boolean;
}

export interface ThemeProductCard {
  imageRatio: ImageRatio;
  imageFit: ImageFit;
  align: CardAlign;
  showVendor: boolean;
  showQuickAdd: boolean;
  /** `swap` shows the second product image on hover. */
  hoverEffect: CardHoverEffect;
  /** The product's short description, under its name. */
  showSummary?: boolean;
  /** `accent` sets the summary in the accent font and colour. */
  summaryStyle?: 'plain' | 'accent';
  /** The SKU, on a line above the photograph. */
  showSku?: boolean;
  /** The product's first tag, as a badge on the photograph. */
  showTag?: boolean;
  /** Whether something in stock says so. Sold out is always said. */
  showStock?: boolean;
  nameSize?: 'normal' | 'large';
  badgeStyle?: BadgeStyle;
  imageFrame?: ImageFrame;
}

/** A surface the merchant defines. Without a background it does not exist. */
export interface ThemeSurface {
  background?: string;
  /** Preferred ink. Unset picks one from the palette; either way it is lifted until it reads. */
  text?: string;
  /** Buttons and links on this surface. Unset uses the brand colour. */
  accent?: string;
  /** Taglines and accent-font lines. Unset follows `accent`. */
  note?: string;
}

export interface ThemeSurfaces {
  /** The ground of a card is `brand.surfaceRaised`. */
  card?: Omit<ThemeSurface, 'background'>;
  one?: ThemeSurface;
  two?: ThemeSurface;
}

/** How every card in the shop is dressed. A section can choose differently for its own. */
export interface ThemeCards {
  surface?: SurfaceId;
  style?: CardStyle;
  decoration?: CardDecoration;
  tilt?: CardTilt;
}

export interface ThemeAnnouncement {
  text: string;
  href?: string;
  enabled: boolean;
}

export interface ThemeHeader {
  layout: HeaderLayout;
  sticky: boolean;
  announcement?: ThemeAnnouncement;
  surface?: GroundId;
}

export interface ThemeFooter {
  layout: FooterLayout;
  showNewsletter: boolean;
  /** Unset keeps the slightly sunken page colour. */
  surface?: GroundId;
}

/** `cover` fills the window, `top` runs across the top and fades out, `tile` repeats. */
export type PageBackgroundFit = 'cover' | 'top' | 'tile';
export type PageBackgroundFocus = 'center' | 'top' | 'bottom' | 'left' | 'right';

export interface ThemePageBackground {
  /** Same-origin path or `https:` URL. Empty means no image. See `pageBackgroundSrc`. */
  image: string;
  fit: PageBackgroundFit;
  /** The part to keep in view when `cover` or `top` crops the image. */
  focus: PageBackgroundFocus;
  /** Width of one repeat in px, for `tile`. */
  tileSize: number;
  /** Percent of the page colour laid over the image. Raised when text would not be readable. */
  veil: number;
  /** Used instead of `image` on a phone. Empty means the same image everywhere. */
  phoneImage?: string;
}

/** What says whose shop this is, wherever it shows up. Not part of a look: presets leave it alone. */
export interface ThemeIdentity {
  /** Header logo. Every image here is an unchecked string; read them through `identity.ts`. */
  logo: string;
  logoSize: 'normal' | 'large';
  /** Keep the shop's name beside the logo. Off suits a logo that already spells it. */
  showName: boolean;
  /** The home page's title in tabs, bookmarks and search results. Empty uses the shop's name. */
  title: string;
  /** The tab icon. Empty uses `appIcon`, then the shop's initial. */
  icon: string;
  /** The icon on a phone's home screen. Empty uses `icon`, then the shop's initial. */
  appIcon: string;
}

export interface ThemeCustom {
  /** Merchant-authored CSS. Hostile input; always run through `sanitizeCustomCss`. */
  css?: string;
}

export interface StorefrontTheme {
  version: 1;
  /** Id of the preset this theme was forked from. */
  preset: string;
  brand: ThemeBrand;
  typography: ThemeTypography;
  shape: ThemeShape;
  buttons: ThemeButtons;
  productCard: ThemeProductCard;
  cards?: ThemeCards;
  surfaces?: ThemeSurfaces;
  header: ThemeHeader;
  footer: ThemeFooter;
  /** Read through `pageBackground()`: the URL and veil in here are unchecked. */
  pageBackground?: ThemePageBackground;
  identity?: ThemeIdentity;
  custom?: ThemeCustom;
}

/**
 * A fully-resolved theme: defaults merged with a preset merged with the
 * merchant's overrides. Everything the renderer needs is present, and
 * `brand.colorOnBrand` has been auto-derived if the merchant did not set it.
 */
export type ResolvedTheme = Omit<StorefrontTheme, 'brand' | 'header' | 'custom'> & {
  brand: ThemeBrand & { colorOnBrand: string };
  header: ThemeHeader & { announcement: ThemeAnnouncement };
  custom: ThemeCustom;
};

/** Recursively optional. The wire format of a theme patch. */
export type DeepPartial<T> = T extends (infer U)[]
  ? U[]
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** The wire shape of a theme: every field optional, always deep-mergeable. */
export type StorefrontThemeInput = DeepPartial<StorefrontTheme>;

/* ------------------------------------------------------------------ *
 * Sections
 * ------------------------------------------------------------------ */

export const SECTION_TYPES = [
  'hero',
  'featured-collection',
  'collection-grid',
  'rich-text',
  'image-with-text',
  'value-props',
  'testimonials',
  'faq',
  'newsletter',
  'blog-posts',
  'logo-bar',
  'countdown',
  'gallery',
  'video',
  'columns',
  'comparison',
] as const;

export type SectionType = (typeof SECTION_TYPES)[number];

export interface Section {
  id: string;
  type: SectionType;
  enabled: boolean;
  settings: Record<string, unknown>;
}

/** Control types the customizer knows how to render generically. */
export const SETTING_FIELD_TYPES = [
  'text',
  'textarea',
  'richtext',
  'image',
  'select',
  'toggle',
  'range',
  'color',
  'collection',
  'product-list',
  'list',
  'datetime',
  'icon',
] as const;

export type SettingFieldType = (typeof SETTING_FIELD_TYPES)[number];

export interface SettingFieldOption {
  value: string;
  label: string;
}

/** Shows a field only while a sibling `select` holds one of these values. */
export interface SettingFieldCondition {
  field: string;
  in: readonly string[];
}

/** Which part of a section's form a field sits in. Unset is the content at the top. */
export type SettingGroup = 'style' | 'background' | 'cards' | 'devices';

export interface SettingField {
  id: string;
  label: string;
  type: SettingFieldType;
  default: unknown;
  help?: string;
  group?: SettingGroup;
  /**
   * Hides a control that would do nothing right now. Editing UI only: the
   * stored value is kept, so switching back restores the merchant's choice.
   */
  visibleWhen?: SettingFieldCondition;
  /** Required for `select`. */
  options?: SettingFieldOption[];
  /** The fields of one item. Required for `list`. */
  itemFields?: SettingField[];
  /** What one item is called, for "Add …" and its row. `list` only. */
  itemName?: string;
  /** Most items a `list` holds. @default 12 */
  maxItems?: number;
  /** Bounds for `range`. */
  min?: number;
  max?: number;
  step?: number;
}

export interface SectionDefinition {
  type: SectionType;
  label: string;
  /** Name of a `@tabler/icons-react` export, e.g. `IconLayoutNavbar`. */
  icon: string;
  description: string;
  defaultSettings: Record<string, unknown>;
  /** How many of this section a single page may hold. */
  maxPerPage: number;
  settingsSchema: SettingField[];
}

/* ------------------------------------------------------------------ *
 * Presets
 * ------------------------------------------------------------------ */

/** Everything a customizer thumbnail needs to draw a preset without rendering it. */
export interface PresetThumbnail {
  background: string;
  surface: string;
  brand: string;
  onBrand: string;
  text: string;
  textMuted: string;
  border: string;
  /** Corner radius in px used by the thumbnail's card/button shapes. */
  radiusPx: number;
  headingFont: FontId;
  bodyFont: FontId;
  headingCase: HeadingCase;
  buttonStyle: ButtonStyle;
  imageRatio: ImageRatio;
  headerLayout: HeaderLayout;
  /** Header ground, when it is not the card colour. */
  header?: string;
  /** Inks on a card, when they are not the page's. */
  cardText?: string;
  cardBrand?: string;
  cardStyle?: CardStyle;
  cardDecoration?: CardDecoration;
  /** Pictures sit in a mount. */
  mat?: boolean;
}

export interface PresetDefinition {
  id: string;
  name: string;
  /** One-line pitch shown under the thumbnail. */
  description: string;
  /** The vertical this look is aimed at. */
  register: string;
  thumbnail: PresetThumbnail;
  theme: StorefrontTheme;
  /**
   * The home page this preset opens with.
   *
   * A preset is a **design**, not a palette (spec section 6), and half of a
   * design is composition: which sections a shop leads with, in what order,
   * carrying what copy. Without this field every preset fell through to one
   * hardcoded list and the six looks were six colourways of a single page.
   *
   * Required, and required to be *different* per preset —
   * `presets.test.ts` fails if any two presets share a composition.
   */
  sections: Section[];
  /** Sign-up saves `sections` as the shop's home page. Only for copy that is all prompts. */
  startWithSections?: boolean;
}

/* ------------------------------------------------------------------ *
 * Zod schemas
 * ------------------------------------------------------------------ */

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** A hex color string. Rejects anything the color engine cannot do math on. */
export const hexColorSchema = z
  .string()
  .trim()
  .regex(HEX_COLOR, 'Must be a hex color such as #1a2b3c');

export const fontIdSchema = z.enum(FONT_IDS);
export const sectionTypeSchema = z.enum(SECTION_TYPES);

export const themeBrandInputSchema = z
  .object({
    color: hexColorSchema,
    colorOnBrand: hexColorSchema,
    surface: hexColorSchema,
    surfaceRaised: hexColorSchema,
    text: hexColorSchema,
    textMuted: hexColorSchema,
    border: hexColorSchema,
    success: hexColorSchema,
    warning: hexColorSchema,
    danger: hexColorSchema,
    scheme: z.enum(['light', 'dark']),
  })
  .partial()
  .strict();

export const themeTypographyInputSchema = z
  .object({
    headingFont: fontIdSchema,
    bodyFont: fontIdSchema,
    scale: z.enum(['compact', 'default', 'spacious']),
    headingWeight: z.union([
      z.literal(500),
      z.literal(600),
      z.literal(700),
      z.literal(800),
    ]),
    headingCase: z.enum(['none', 'uppercase']),
    headingTracking: z.number().min(-0.04).max(0.04),
    labelFont: z.union([fontIdSchema, z.literal('body')]),
    labelCase: z.enum(['none', 'uppercase']),
    accentFont: z.union([fontIdSchema, z.literal('body')]),
  })
  .partial()
  .strict();

export const themeShapeInputSchema = z
  .object({
    radius: z.enum(['square', 'soft', 'rounded', 'pill']),
    borderWidth: z.union([z.literal(0), z.literal(1), z.literal(2)]),
    shadow: z.enum(['none', 'subtle', 'lifted']),
    density: z.enum(['compact', 'default', 'roomy']),
    rules: z.enum(['solid', 'dashed', 'dotted']),
  })
  .partial()
  .strict();

export const themeButtonsInputSchema = z
  .object({
    style: z.enum(['solid', 'outline', 'soft']),
    uppercase: z.boolean(),
  })
  .partial()
  .strict();

export const themeProductCardInputSchema = z
  .object({
    imageRatio: z.enum(['square', 'portrait', 'landscape', 'wide']),
    imageFit: z.enum(['cover', 'contain']),
    align: z.enum(['left', 'center']),
    showVendor: z.boolean(),
    showQuickAdd: z.boolean(),
    hoverEffect: z.enum(['none', 'lift', 'zoom', 'swap']),
    showSummary: z.boolean(),
    summaryStyle: z.enum(['plain', 'accent']),
    showSku: z.boolean(),
    showTag: z.boolean(),
    showStock: z.boolean(),
    nameSize: z.enum(['normal', 'large']),
    badgeStyle: z.enum(BADGE_STYLES),
    imageFrame: z.enum(IMAGE_FRAMES),
  })
  .partial()
  .strict();

const surfaceInkSchema = { text: hexColorSchema, accent: hexColorSchema, note: hexColorSchema };
const themeSurfaceInputSchema = z
  .object({ background: hexColorSchema, ...surfaceInkSchema })
  .partial()
  .strict();

export const themeSurfacesInputSchema = z
  .object({
    card: z.object(surfaceInkSchema).partial().strict(),
    one: themeSurfaceInputSchema,
    two: themeSurfaceInputSchema,
  })
  .partial()
  .strict();

export const themeCardsInputSchema = z
  .object({
    surface: z.enum(SURFACE_IDS),
    style: z.enum(CARD_STYLES),
    decoration: z.enum(CARD_DECORATIONS),
    tilt: z.enum(CARD_TILTS),
  })
  .partial()
  .strict();

const groundIdSchema = z.enum(['page', ...SURFACE_IDS]);

export const themeAnnouncementInputSchema = z
  .object({
    text: z.string().max(200),
    href: z.string().max(2048),
    enabled: z.boolean(),
  })
  .partial()
  .strict();

export const themeHeaderInputSchema = z
  .object({
    layout: z.enum(['logo-left', 'logo-center', 'logo-left-nav-below']),
    sticky: z.boolean(),
    announcement: themeAnnouncementInputSchema,
    surface: groundIdSchema,
  })
  .partial()
  .strict();

export const themeFooterInputSchema = z
  .object({
    layout: z.enum(['columns', 'minimal']),
    showNewsletter: z.boolean(),
    surface: groundIdSchema,
  })
  .partial()
  .strict();

/** Hard cap on merchant CSS. Mirrors `MAX_CUSTOM_CSS_LENGTH` in `sanitize.ts`. */
export const MAX_CUSTOM_CSS_LENGTH = 20_000;

export const themePageBackgroundInputSchema = z
  .object({
    // Any string: this autosaves as it is typed, and half a URL must not fail the whole draft.
    // `pageBackgroundSrc` decides at render whether it is painted.
    image: z.string().max(2048),
    fit: z.enum(['cover', 'top', 'tile']),
    focus: z.enum(['center', 'top', 'bottom', 'left', 'right']),
    tileSize: z.number().min(40).max(1200),
    veil: z.number().min(0).max(100),
    phoneImage: z.string().max(2048),
  })
  .partial()
  .strict();

export const themeIdentityInputSchema = z
  .object({
    logo: z.string().max(2048),
    logoSize: z.enum(['normal', 'large']),
    showName: z.boolean(),
    title: z.string().max(120, 'Keep the browser tab title to 120 characters or fewer'),
    icon: z.string().max(2048),
    appIcon: z.string().max(2048),
  })
  .partial()
  .strict();

export const themeCustomInputSchema = z
  .object({
    css: z.string().max(MAX_CUSTOM_CSS_LENGTH, 'Custom CSS is too long'),
  })
  .partial()
  .strict();

/**
 * The validated wire shape of a theme patch. Every field is optional; unknown
 * keys are rejected so a typo silently persisting into JSONB is impossible.
 */
export const storefrontThemeInputSchema = z
  .object({
    version: z.literal(1),
    preset: z.string().min(1).max(64),
    brand: themeBrandInputSchema,
    typography: themeTypographyInputSchema,
    shape: themeShapeInputSchema,
    buttons: themeButtonsInputSchema,
    productCard: themeProductCardInputSchema,
    cards: themeCardsInputSchema,
    surfaces: themeSurfacesInputSchema,
    header: themeHeaderInputSchema,
    footer: themeFooterInputSchema,
    pageBackground: themePageBackgroundInputSchema,
    identity: themeIdentityInputSchema,
    custom: themeCustomInputSchema,
  })
  .partial()
  .strict();

/** A single home-page section. Settings are free-form but bounded in size. */
export const sectionSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Section ids may only contain letters, numbers, - and _'),
  type: sectionTypeSchema,
  enabled: z.boolean(),
  settings: z.record(z.string(), z.unknown()).default({}),
});

/** Maximum sections a single home page may hold. */
export const MAX_SECTIONS_PER_PAGE = 40;

export const sectionsSchema = z
  .array(sectionSchema)
  .max(MAX_SECTIONS_PER_PAGE)
  .superRefine((sections, ctx) => {
    const seen = new Set<string>();
    for (const [index, section] of sections.entries()) {
      if (seen.has(section.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [index, 'id'],
          message: `Duplicate section id "${section.id}"`,
        });
      }
      seen.add(section.id);
    }
  });

/** Body accepted by `PUT /api/admin/storefront-theme`. */
export const saveDraftBodySchema = z
  .object({
    theme: storefrontThemeInputSchema.optional(),
    sections: sectionsSchema.optional(),
    /**
     * Header and footer menus. Publishes in the same transaction as the
     * sections that link to them — see migration 025 for why they are not a
     * separate resource.
     */
    navigation: storeNavigationSchema.optional(),
  })
  .strict()
  .refine(
    (body) =>
      body.theme !== undefined || body.sections !== undefined || body.navigation !== undefined,
    'Provide at least one of "theme", "sections" or "navigation"',
  );

export type SaveDraftBody = z.infer<typeof saveDraftBodySchema>;
