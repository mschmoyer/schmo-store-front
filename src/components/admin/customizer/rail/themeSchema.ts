/**
 * The theme settings, described in exactly the same `SettingField` vocabulary
 * the engine uses for sections.
 *
 * Doing it this way means the theme panels reuse the very same controls as the
 * section panels — one colour picker, one range control, one toggle in the
 * whole product. The only extra a theme field needs over a section field is the
 * dotted path it writes to and, for the few numeric enums, a coercion back off
 * the string a `<select>` hands us.
 *
 * Option lists mirror `types.ts`. They are deliberately spelled out rather than
 * derived from the Zod schemas, because the merchant-facing wording ("Rounded",
 * "Roomy") is a product decision, not a type.
 */

import {
  BASE_THEME,
  PRESET_LIST,
  surfaceTokens,
  type ResolvedTheme,
  type SettingField,
} from '@/lib/storefront-theme';

import type { ChoiceDrawing } from '../controls/ChoiceTiles';
import type { ThemeGroupId } from '../state/types';

export interface ThemeFieldDescriptor {
  /** Dotted path into the theme patch, e.g. `brand.color`. */
  path: string;
  field: SettingField;
  /**
   * Convert the control's output before it is written to the theme.
   * Needed for the numeric enums, since a `<select>` only speaks strings.
   * @param value - Whatever the control produced
   */
  coerce?: (value: unknown) => unknown;
  /** Render a select as a segmented control. Set for short, scannable choices. */
  segmented?: boolean;
  /** Render a select as small drawings, for looks a word does not describe. */
  drawing?: ChoiceDrawing;
  /**
   * What an optional colour comes out as while it is unset.
   * @param theme - The resolved theme
   */
  automatic?: (theme: ResolvedTheme) => string | undefined;
  /** The engine fills this in, so the resolved value is not something anybody chose. */
  derived?: boolean;
  /**
   * Hide the control while it would have no effect.
   * @param read - Reads the effective value at a theme path
   */
  showWhen?: (read: (path: string) => unknown) => boolean;
}

export interface ThemeGroup {
  id: ThemeGroupId;
  label: string;
  /** `@tabler/icons-react` export name. */
  icon: string;
  /** One line under the group title in the rail. */
  description: string;
  /** Empty for the groups that need a bespoke panel (presets, type, CSS). */
  fields: ThemeFieldDescriptor[];
}

/**
 * Build a colour descriptor.
 * @param path - Dotted theme path
 * @param label - Merchant-facing label
 * @param help - Optional help text
 * @param optional - True when clearing the field hands the choice to the engine
 * @returns A theme field descriptor
 */
function color(
  path: string,
  label: string,
  help?: string,
  optional = false,
): ThemeFieldDescriptor {
  return {
    path,
    field: { id: path, label, type: 'color', default: optional ? '' : '#000000', help },
  };
}

/**
 * Build a select descriptor.
 * @param path - Dotted theme path
 * @param label - Merchant-facing label
 * @param options - Value/label pairs
 * @param extra - Segmented flag, coercion and help text
 * @returns A theme field descriptor
 */
function select(
  path: string,
  label: string,
  options: Array<[string, string]>,
  extra: {
    segmented?: boolean;
    drawing?: ChoiceDrawing;
    coerce?: (value: unknown) => unknown;
    help?: string;
  } = {},
): ThemeFieldDescriptor {
  return {
    path,
    field: {
      id: path,
      label,
      type: 'select',
      default: options[0][0],
      options: options.map(([value, optionLabel]) => ({ value, label: optionLabel })),
      help: extra.help,
    },
    segmented: extra.segmented ?? options.length <= 4,
    drawing: extra.drawing,
    coerce: extra.coerce,
  };
}

/**
 * Build a toggle descriptor.
 * @param path - Dotted theme path
 * @param label - Merchant-facing label
 * @param help - Optional help text
 * @param on - Its state in a theme that says nothing
 * @returns A theme field descriptor
 */
function toggle(path: string, label: string, help?: string, on = false): ThemeFieldDescriptor {
  return { path, field: { id: path, label, type: 'toggle', default: on, help } };
}

/**
 * Build a text descriptor.
 * @param path - Dotted theme path
 * @param label - Merchant-facing label
 * @param help - Optional help text
 * @returns A theme field descriptor
 */
function text(path: string, label: string, help?: string): ThemeFieldDescriptor {
  return { path, field: { id: path, label, type: 'text', default: '', help } };
}

/** `<select>` gives us strings; the theme's numeric enums need numbers back. */
const toNumber = (value: unknown): number => Number(value);

export const COLOR_FIELDS: ThemeFieldDescriptor[] = [
  color('brand.color', 'Brand colour', 'Buttons, links and accents across your shop.'),
  {
    ...color(
      'brand.colorOnBrand',
      'Text on brand',
      'Leave on automatic and this is always readable, whatever brand colour you pick.',
      true,
    ),
    automatic: (theme) => theme.brand.colorOnBrand,
    derived: true,
  },
  color(
    'brand.surface',
    'Page background',
    'The colour behind every page. To put a picture there, see Background image.',
  ),
  color('brand.surfaceRaised', 'Card background', 'For the text on cards, see Surfaces.'),
  color('brand.text', 'Text'),
  color('brand.textMuted', 'Muted text', 'Captions, meta lines and secondary copy.'),
  color('brand.border', 'Borders'),
  color('brand.success', 'In stock / success'),
  color('brand.warning', 'Low stock / warning'),
  color('brand.danger', 'Out of stock / error'),
  select(
    'brand.scheme',
    'Colour scheme',
    [
      ['light', 'Light'],
      ['dark', 'Dark'],
    ],
    { segmented: true, help: 'Tells the engine how to build shadows and overlays.' },
  ),
];

/** The surfaces a merchant can edit, in the order the panel shows them. */
export type EditableSurface = 'card' | 'one' | 'two';

/**
 * The optional inks of one surface.
 * @param id - The surface
 * @returns Its text, accent and tagline colours
 */
function surfaceInks(id: EditableSurface): ThemeFieldDescriptor[] {
  return [
    {
      ...color(`surfaces.${id}.text`, 'Text', 'Automatic picks a colour from your palette that reads well here.', true),
      automatic: (theme) => surfaceTokens(theme, id)?.text,
    },
    {
      ...color(`surfaces.${id}.accent`, 'Buttons and links', 'Automatic uses your brand colour.', true),
      automatic: (theme) => surfaceTokens(theme, id)?.brand,
    },
    {
      ...color(`surfaces.${id}.note`, 'Taglines', 'For lines in your accent font. Automatic matches the links.', true),
      automatic: (theme) => {
        const tokens = surfaceTokens(theme, id);
        return tokens?.noteInk ?? tokens?.brandInk;
      },
    },
  ];
}

/** Each surface's own fields. The card's background is the palette's, so both panels edit one value. */
export const SURFACE_FIELDS: Record<EditableSurface, ThemeFieldDescriptor[]> = {
  card: [color('brand.surfaceRaised', 'Background'), ...surfaceInks('card')],
  one: [color('surfaces.one.background', 'Background'), ...surfaceInks('one')],
  two: [color('surfaces.two.background', 'Background'), ...surfaceInks('two')],
};

/** Where to go for a surface that is not on offer yet. */
const MORE_SURFACES = 'Set up more colours under Surfaces.';

export const CARD_FIELDS: ThemeFieldDescriptor[] = [
  select(
    'cards.style',
    'Style',
    [
      ['theme', 'Standard'],
      ['flat', 'Flat'],
      ['outline', 'Outline'],
      ['raised', 'Raised'],
      ['paper', 'Paper'],
      ['ticket', 'Ticket'],
    ],
    { drawing: 'card' },
  ),
  select(
    'cards.surface',
    'Colour',
    [
      ['card', 'Card colour'],
      ['brand', 'Brand colour'],
      ['one', 'Surface one'],
      ['two', 'Surface two'],
    ],
    { segmented: false, help: `Text adjusts so it stays readable. ${MORE_SURFACES}` },
  ),
  select(
    'cards.decoration',
    'Decoration',
    [
      ['none', 'None'],
      ['tape', 'Tape'],
      ['pin', 'Pin'],
      ['corners', 'Corner marks'],
    ],
    { drawing: 'decoration' },
  ),
  select(
    'cards.tilt',
    'Angle',
    [
      ['none', 'Straight'],
      ['slight', 'Slightly tilted'],
    ],
    { drawing: 'tilt' },
  ),
];

/** The other settings only mean something once there is an image. */
const hasPageImage = (read: (path: string) => unknown): boolean =>
  Boolean(read('pageBackground.image'));

export const PAGE_BACKGROUND_FIELDS: ThemeFieldDescriptor[] = [
  {
    path: 'pageBackground.image',
    field: {
      id: 'pageBackground.image',
      label: 'Background image',
      type: 'image',
      default: '',
      help: 'Shown behind every page of your shop. Cards, the header and the footer keep their own colour. Upload an image above, or paste an image URL (https).',
    },
  },
  {
    ...select(
      'pageBackground.fit',
      'Fit',
      [
        ['cover', 'Fill the screen'],
        ['top', 'Top of page'],
        ['tile', 'Repeat'],
      ],
      {
        segmented: true,
        help: 'Fill the screen stays still while the page scrolls. Top of page scrolls away and fades into your page colour. Repeat suits a pattern or texture.',
      },
    ),
    showWhen: hasPageImage,
  },
  {
    ...select(
      'pageBackground.focus',
      'Image focus',
      [
        ['center', 'Center'],
        ['top', 'Top'],
        ['bottom', 'Bottom'],
        ['left', 'Left'],
        ['right', 'Right'],
      ],
      { help: 'The part of the image to keep in view when it is cropped to fit a screen.' },
    ),
    showWhen: (read) => hasPageImage(read) && read('pageBackground.fit') !== 'tile',
  },
  {
    path: 'pageBackground.tileSize',
    field: {
      id: 'pageBackground.tileSize',
      label: 'Pattern size',
      type: 'range',
      default: BASE_THEME.pageBackground?.tileSize,
      min: 80,
      max: 960,
      step: 20,
      help: 'How wide one repeat is, in pixels.',
    },
    showWhen: (read) => hasPageImage(read) && read('pageBackground.fit') === 'tile',
  },
  {
    path: 'pageBackground.veil',
    field: {
      id: 'pageBackground.veil',
      label: 'Fade into the page colour',
      type: 'range',
      default: BASE_THEME.pageBackground?.veil,
      min: 0,
      max: 95,
      step: 5,
      help: 'Higher is calmer. It never goes so low that your text stops being readable.',
    },
    showWhen: hasPageImage,
  },
  {
    path: 'pageBackground.phoneImage',
    field: {
      id: 'pageBackground.phoneImage',
      label: 'Image on phones',
      type: 'image',
      default: '',
      help: 'Optional. A tall picture suits a phone better than a wide one cropped. Leave empty to use the same image.',
    },
    showWhen: hasPageImage,
  },
];

/** The fonts a merchant picks, each drawn by the previewing font picker. */
export const FONT_FIELDS: ReadonlyArray<{
  path: string;
  label: string;
  help?: string;
  /** Offers "Same as body text", stored as `body`. */
  followsBody?: boolean;
}> = [
  { path: 'typography.headingFont', label: 'Heading font' },
  { path: 'typography.bodyFont', label: 'Body font' },
  {
    path: 'typography.labelFont',
    label: 'Label font',
    help: 'Menus, buttons, badges, prices and the small lines above headings.',
    followsBody: true,
  },
  {
    path: 'typography.accentFont',
    label: 'Accent font',
    help: 'Taglines and product summaries. A handwritten or display font works well here.',
    followsBody: true,
  },
];

export const TYPOGRAPHY_FIELDS: ThemeFieldDescriptor[] = [
  select(
    'typography.scale',
    'Type scale',
    [
      ['compact', 'Compact'],
      ['default', 'Default'],
      ['spacious', 'Spacious'],
    ],
    { segmented: true },
  ),
  select(
    'typography.headingWeight',
    'Heading weight',
    [
      ['500', 'Medium'],
      ['600', 'Semibold'],
      ['700', 'Bold'],
      ['800', 'Heavy'],
    ],
    { segmented: true, coerce: toNumber },
  ),
  select(
    'typography.headingCase',
    'Heading case',
    [
      ['none', 'As typed'],
      ['uppercase', 'UPPERCASE'],
    ],
    { segmented: true },
  ),
  select(
    'typography.labelCase',
    'Menu link case',
    [
      ['none', 'As typed'],
      ['uppercase', 'UPPERCASE'],
    ],
    { segmented: true },
  ),
  {
    path: 'typography.headingTracking',
    field: {
      id: 'typography.headingTracking',
      label: 'Heading letter spacing',
      type: 'range',
      default: 0,
      min: -0.04,
      max: 0.04,
      step: 0.005,
      help: 'Negative tightens, positive opens up. Measured in em.',
    },
  },
];

export const SHAPE_FIELDS: ThemeFieldDescriptor[] = [
  select(
    'shape.radius',
    'Corners',
    [
      ['square', 'Square'],
      ['soft', 'Soft'],
      ['rounded', 'Rounded'],
      ['pill', 'Pill'],
    ],
    { segmented: true },
  ),
  select(
    'shape.borderWidth',
    'Border weight',
    [
      ['0', 'None'],
      ['1', 'Hairline'],
      ['2', 'Heavy'],
    ],
    { segmented: true, coerce: toNumber },
  ),
  select(
    'shape.shadow',
    'Elevation',
    [
      ['none', 'Flat'],
      ['subtle', 'Subtle'],
      ['lifted', 'Lifted'],
    ],
    { segmented: true },
  ),
  select(
    'shape.density',
    'Density',
    [
      ['compact', 'Compact'],
      ['default', 'Default'],
      ['roomy', 'Roomy'],
    ],
    { segmented: true, help: 'Scales every gap and page width at once.' },
  ),
  select(
    'shape.rules',
    'Dividing lines',
    [
      ['solid', 'Solid'],
      ['dashed', 'Dashed'],
      ['dotted', 'Dotted'],
    ],
    { drawing: 'rule' },
  ),
];

export const BUTTON_FIELDS: ThemeFieldDescriptor[] = [
  select(
    'buttons.style',
    'Button style',
    [
      ['solid', 'Solid'],
      ['outline', 'Outline'],
      ['soft', 'Soft'],
    ],
    { segmented: true },
  ),
  toggle('buttons.uppercase', 'Uppercase button labels'),
];

export const PRODUCT_CARD_FIELDS: ThemeFieldDescriptor[] = [
  select(
    'productCard.imageRatio',
    'Image shape',
    [
      ['square', 'Square'],
      ['portrait', 'Portrait'],
      ['landscape', 'Landscape'],
      ['wide', 'Wide'],
    ],
    { segmented: true },
  ),
  select(
    'productCard.imageFit',
    'Image fit',
    [
      ['cover', 'Fill the frame'],
      ['contain', 'Fit inside'],
    ],
    { segmented: true, help: 'Use "fit inside" when your photos are cut-outs on white.' },
  ),
  select(
    'productCard.align',
    'Text alignment',
    [
      ['left', 'Left'],
      ['center', 'Centered'],
    ],
    { segmented: true },
  ),
  select(
    'productCard.hoverEffect',
    'Hover effect',
    [
      ['none', 'None'],
      ['lift', 'Lift'],
      ['zoom', 'Zoom'],
      ['swap', 'Second image'],
    ],
    { segmented: true },
  ),
  select(
    'productCard.imageFrame',
    'Image frame',
    [
      ['none', 'None'],
      ['line', 'Thin line'],
      ['mat', 'Mat'],
      ['duotone', 'Two-tone'],
    ],
    { drawing: 'frame', help: 'Two-tone recolours photos in your brand colour.' },
  ),
  select(
    'productCard.badgeStyle',
    'Badge style',
    [
      ['pill', 'Pill'],
      ['stamp', 'Stamp'],
      ['tag', 'Tag'],
    ],
    { drawing: 'badge', help: 'For Sale, Sold out and similar.' },
  ),
  select(
    'productCard.nameSize',
    'Name size',
    [
      ['normal', 'Normal'],
      ['large', 'Large'],
    ],
    { segmented: true },
  ),
  toggle('productCard.showSummary', 'Show the short description', 'The product’s own, under its name.'),
  {
    ...select(
      'productCard.summaryStyle',
      'Description style',
      [
        ['plain', 'Plain'],
        ['accent', 'Accent font'],
      ],
      { segmented: true, help: 'Choose the accent font under Typography.' },
    ),
    showWhen: (read) => read('productCard.showSummary') === true,
  },
  toggle('productCard.showVendor', 'Show the vendor name'),
  toggle('productCard.showSku', 'Show the SKU', 'On a small line above the photo.'),
  toggle('productCard.showTag', 'Show the first tag as a badge'),
  toggle(
    'productCard.showStock',
    'Say when something is in stock',
    'Low stock and sold out are always shown.',
    true,
  ),
  toggle('productCard.showQuickAdd', 'Show a quick-add button'),
];

export const HEADER_FIELDS: ThemeFieldDescriptor[] = [
  select('header.layout', 'Layout', [
    ['logo-left', 'Logo left, nav beside it'],
    ['logo-center', 'Logo centered'],
    ['logo-left-nav-below', 'Logo left, nav below'],
  ]),
  select(
    'header.surface',
    'Colour',
    [
      ['page', 'Page background'],
      ['card', 'Card colour'],
      ['brand', 'Brand colour'],
      ['one', 'Surface one'],
      ['two', 'Surface two'],
    ],
    { segmented: false, help: MORE_SURFACES },
  ),
  toggle('header.sticky', 'Stick to the top when scrolling'),
  toggle('header.announcement.enabled', 'Show an announcement bar'),
  // Deliberately an *example*, not a default. Presets used to ship this bar
  // switched on with copy like "Next-day dispatch on every order placed before
  // 3pm" already in it, so choosing a theme published a delivery promise the
  // merchant had never read, let alone agreed to. The words a shop puts above
  // its own header have to be typed by the person who has to honour them.
  text(
    'header.announcement.text',
    'Announcement text',
    'Whatever you want across the top of every page — for example "Free shipping over $50". Write your own: this bar is a promise to your customers.',
  ),
  text('header.announcement.href', 'Announcement link', 'Optional. A path such as /products.'),
];

export const FOOTER_FIELDS: ThemeFieldDescriptor[] = [
  select(
    'footer.layout',
    'Layout',
    [
      ['columns', 'Columns'],
      ['minimal', 'Minimal'],
    ],
    { segmented: true },
  ),
  select(
    'footer.surface',
    'Colour',
    [
      ['page', 'Standard'],
      ['card', 'Card colour'],
      ['brand', 'Brand colour'],
      ['one', 'Surface one'],
      ['two', 'Surface two'],
    ],
    { segmented: false, help: MORE_SURFACES },
  ),
  toggle('footer.showNewsletter', 'Show the newsletter signup'),
];

/** The other logo settings only mean something once there is one. */
const hasLogo = (read: (path: string) => unknown): boolean => Boolean(read('identity.logo'));

/**
 * Build an image descriptor.
 * @param path - Dotted theme path
 * @param label - Merchant-facing label
 * @param help - What it is for, and what stands in while it is empty
 * @returns A theme field descriptor
 */
function image(path: string, label: string, help: string): ThemeFieldDescriptor {
  return { path, field: { id: path, label, type: 'image', default: '', help } };
}

/** Header settings, then what the preview cannot show, which `IdentityPanel` draws a sample of. */
export const LOGO_FIELDS: ThemeFieldDescriptor[] = [
  image('identity.logo', 'Logo', 'Shown at the top of every page. A PNG with a see-through background suits any colour.'),
  {
    ...select('identity.logoSize', 'Logo size', [
      ['normal', 'Normal'],
      ['large', 'Large'],
    ]),
    showWhen: hasLogo,
  },
  {
    ...toggle(
      'identity.showName',
      "Show your shop's name beside it",
      'Turn this off if your logo already spells your name.',
      true,
    ),
    showWhen: hasLogo,
  },
];

export const TAB_FIELDS: ThemeFieldDescriptor[] = [
  text(
    'identity.title',
    'Browser tab title',
    "What tabs, bookmarks and search results call your home page. Other pages show their own name and then your shop's.",
  ),
  image('identity.icon', 'Tab icon', "Square works best. Empty uses your shop's first letter on your brand colour."),
  image(
    'identity.appIcon',
    'App icon',
    "Shown when someone adds your shop to their phone's home screen. Empty uses the tab icon.",
  ),
];

/** The theme panels, in the order the rail lists them. */
export const THEME_GROUPS: ThemeGroup[] = [
  {
    id: 'presets',
    label: 'Presets',
    icon: 'IconTemplate',
    description: `${PRESET_LIST.length} complete looks to start from`,
    fields: [],
  },
  {
    id: 'identity',
    label: 'Logo and icons',
    icon: 'IconBuildingStore',
    description: 'Logo, browser tab, phone home screen',
    fields: [...LOGO_FIELDS, ...TAB_FIELDS],
  },
  {
    id: 'colors',
    label: 'Colours',
    icon: 'IconPalette',
    description: 'Brand, backgrounds, text and status',
    fields: COLOR_FIELDS,
  },
  {
    id: 'page-background',
    label: 'Background image',
    icon: 'IconPhoto',
    description: 'A picture or pattern behind every page.',
    fields: PAGE_BACKGROUND_FIELDS,
  },
  {
    id: 'surfaces',
    label: 'Surfaces',
    icon: 'IconColorSwatch',
    description: 'Colours for cards and sections',
    fields: [...SURFACE_FIELDS.card, ...SURFACE_FIELDS.one, ...SURFACE_FIELDS.two],
  },
  {
    id: 'typography',
    label: 'Typography',
    icon: 'IconLetterCase',
    description: 'Fonts, scale, weight and tracking',
    fields: TYPOGRAPHY_FIELDS,
  },
  {
    id: 'shape',
    label: 'Shape & density',
    icon: 'IconBorderRadius',
    description: 'Corners, borders, elevation, spacing',
    fields: SHAPE_FIELDS,
  },
  {
    id: 'buttons',
    label: 'Buttons',
    icon: 'IconClick',
    description: 'Fill style and label casing',
    fields: BUTTON_FIELDS,
  },
  {
    id: 'cards',
    label: 'Cards',
    icon: 'IconCards',
    description: 'Style, colour, decoration, angle',
    fields: CARD_FIELDS,
  },
  {
    id: 'product-card',
    label: 'Product cards',
    icon: 'IconLayoutBoard',
    description: 'Photo, badges and what each one says',
    fields: PRODUCT_CARD_FIELDS,
  },
  {
    id: 'header',
    label: 'Header',
    icon: 'IconLayoutNavbar',
    description: 'Layout, colour, announcement bar',
    fields: HEADER_FIELDS,
  },
  {
    id: 'footer',
    label: 'Footer',
    icon: 'IconLayoutBottombar',
    description: 'Layout, colour, newsletter',
    fields: FOOTER_FIELDS,
  },
  {
    id: 'custom-css',
    label: 'Custom CSS',
    icon: 'IconCode',
    description: 'Sanitised and scoped to your shop',
    fields: [],
  },
];
