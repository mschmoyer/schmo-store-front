/**
 * The section type registry (spec section 8).
 *
 * The store home page is an ordered list of sections. Each type declares its
 * label, icon, description, default settings, an instance cap, and a **settings
 * schema** — an array of field descriptors the customizer turns into an editing
 * form generically. Adding a new section type therefore means adding an entry
 * here and a component to the renderer's map; it must never mean writing new
 * customizer UI.
 *
 * Icon names refer to `@tabler/icons-react` exports. The registry only carries
 * the name so this module stays free of React imports and can be used from the
 * API layer and from Node scripts.
 */

import type {
  Section,
  SectionDefinition,
  SectionType,
  SettingField,
} from './types';
import { SECTION_TYPES } from './types';
import { isSafeNavHref } from './navigation';
import { EXTRA_BACKGROUND_OPTIONS, sharedSectionFields } from './section-style';

/**
 * Build the default settings object from a settings schema.
 * Keeps `defaultSettings` and `settingsSchema` from drifting apart.
 * @param fields - The section's settings schema
 * @returns A settings record populated with each field's default
 */
function defaultsFrom(fields: SettingField[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) out[field.id] = field.default;
  return out;
}

/**
 * Join a type's own fields to the ones every section shares.
 * @param type - The section type
 * @param fields - The type's own settings schema
 * @returns The schema and its defaults
 */
function schemaFor(
  type: SectionType,
  fields: SettingField[],
): Pick<SectionDefinition, 'settingsSchema' | 'defaultSettings'> {
  const settingsSchema = [...fields, ...sharedSectionFields(type, fields)];
  return { settingsSchema, defaultSettings: defaultsFrom(settingsSchema) };
}

/**
 * The description a screen reader gives for an image that says something.
 * @param id - Field id
 * @param visibleWhen - When the image itself is offered
 * @returns The field
 */
function altField(id: string, visibleWhen?: SettingField['visibleWhen']): SettingField {
  return {
    id,
    label: 'Image description',
    type: 'text',
    default: '',
    help: 'Read aloud to shoppers who cannot see the image. Leave blank if it is only decoration.',
    ...(visibleWhen ? { visibleWhen } : {}),
  };
}

/** One field of a list item. Blank by default: a new item starts empty. */
const itemText = (id: string, label: string, type: 'text' | 'textarea' = 'text'): SettingField => ({
  id,
  label,
  type,
  default: '',
});

const HEADING_ALIGN_OPTIONS = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
];

const heroFields: SettingField[] = [
  {
    id: 'eyebrow',
    label: 'Eyebrow',
    type: 'text',
    default: '',
    help: 'Small label above the headline. Leave blank to hide it.',
  },
  {
    id: 'eyebrowStyle',
    label: 'Eyebrow style',
    type: 'select',
    default: 'label',
    options: [
      { value: 'label', label: 'Small label' },
      { value: 'accent', label: 'Accent font' },
    ],
    help: 'Choose the accent font under Theme, Typography.',
  },
  { id: 'heading', label: 'Headline', type: 'text', default: 'Built to last. Priced to move.' },
  {
    id: 'headingImage',
    label: 'Headline artwork',
    type: 'image',
    default: '',
    help: 'Shown in place of the headline, for lettering or a logo. The headline is still what search engines and screen readers get.',
  },
  {
    id: 'subheading',
    label: 'Supporting copy',
    type: 'textarea',
    default:
      '[One line on why someone should buy from you. Say only what you will honour.]',
  },
  { id: 'primaryLabel', label: 'Button label', type: 'text', default: 'Shop all' },
  {
    id: 'primaryHref',
    label: 'Button link',
    type: 'text',
    default: '/products',
    help: 'A path on your store, such as /products or /pages/about.',
  },
  { id: 'secondaryLabel', label: 'Secondary button label', type: 'text', default: '' },
  { id: 'secondaryHref', label: 'Secondary button link', type: 'text', default: '' },
  { id: 'image', label: 'Background image', type: 'image', default: '' },
  altField('imageAlt'),
  {
    id: 'phoneImage',
    label: 'Image on phones',
    type: 'image',
    default: '',
    help: 'Leave blank to use the same image everywhere.',
  },
  // Every default from here down is the look the hero had before the option
  // existed. Stored heroes are backfilled from these, so changing one restyles
  // live shops.
  {
    id: 'layout',
    label: 'Layout',
    type: 'select',
    default: 'split',
    options: [
      { value: 'split', label: 'Text beside image' },
      { value: 'overlay', label: 'Text over image' },
      { value: 'panel', label: 'Text panel overlapping image' },
      { value: 'text-only', label: 'Text only' },
    ],
  },
  {
    id: 'width',
    label: 'Width',
    type: 'select',
    default: 'contained',
    options: [
      { value: 'contained', label: 'Within the page' },
      { value: 'full', label: 'Edge to edge' },
    ],
  },
  {
    id: 'background',
    label: 'Color',
    type: 'select',
    default: 'surface',
    options: [
      { value: 'surface', label: 'Page background' },
      { value: 'brand', label: 'Brand color' },
      ...EXTRA_BACKGROUND_OPTIONS,
    ],
    help: 'Fills behind the text. With text over an image, it tints the image instead.',
  },
  {
    id: 'headingSize',
    label: 'Headline size',
    type: 'select',
    default: 'theme',
    options: [
      { value: 'theme', label: 'Match theme' },
      { value: 'large', label: 'Large' },
      { value: 'display', label: 'Display' },
    ],
    help: 'Display suits a headline of a few words.',
  },
  {
    id: 'height',
    label: 'Height',
    type: 'select',
    default: 'medium',
    options: [
      { value: 'small', label: 'Small' },
      { value: 'medium', label: 'Medium' },
      { value: 'large', label: 'Full screen' },
    ],
  },
  { id: 'align', label: 'Text alignment', type: 'select', default: 'left', options: HEADING_ALIGN_OPTIONS },
  {
    id: 'imageFrame',
    label: 'Image framing',
    type: 'select',
    default: 'framed',
    options: [
      { value: 'framed', label: 'Crop to fill the frame' },
      { value: 'cutout', label: 'Whole image, no frame' },
    ],
    help: 'No frame suits a logo, an illustration or a product on a transparent background.',
    visibleWhen: { field: 'layout', in: ['split'] },
  },
  {
    id: 'imageFocus',
    label: 'Image focus',
    type: 'select',
    default: 'center',
    options: [
      { value: 'center', label: 'Center' },
      { value: 'top', label: 'Top' },
      { value: 'bottom', label: 'Bottom' },
      { value: 'left', label: 'Left' },
      { value: 'right', label: 'Right' },
    ],
    help: 'The part of the image to keep in view when it is cropped to fit a screen.',
    visibleWhen: { field: 'layout', in: ['split', 'overlay', 'panel'] },
  },
  {
    id: 'overlayStyle',
    label: 'Dimming style',
    type: 'select',
    default: 'even',
    options: [
      { value: 'even', label: 'Whole image' },
      { value: 'fade', label: 'Only behind the text' },
    ],
    visibleWhen: { field: 'layout', in: ['overlay'] },
  },
  {
    id: 'overlayOpacity',
    label: 'Image dimming',
    type: 'range',
    default: 35,
    min: 0,
    max: 80,
    step: 5,
    help: 'Your store dims further than this when the text would be hard to read.',
    visibleWhen: { field: 'layout', in: ['overlay'] },
  },
];

const featuredCollectionFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: 'Featured' },
  { id: 'subheading', label: 'Supporting copy', type: 'text', default: '' },
  {
    id: 'collection',
    label: 'Collection',
    type: 'collection',
    default: '',
    help: 'Leave blank to show your featured products.',
  },
  {
    id: 'products',
    label: 'Or pick products by hand',
    type: 'product-list',
    default: [],
    help: 'Overrides the collection when set.',
  },
  { id: 'limit', label: 'Products shown', type: 'range', default: 8, min: 2, max: 24, step: 1 },
  {
    id: 'columns',
    label: 'Columns on desktop',
    type: 'range',
    default: 4,
    min: 2,
    max: 6,
    step: 1,
  },
  { id: 'showViewAll', label: 'Show "view all" link', type: 'toggle', default: true },
];

const collectionGridFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: 'Shop by category' },
  { id: 'limit', label: 'Collections shown', type: 'range', default: 6, min: 2, max: 12, step: 1 },
  { id: 'columns', label: 'Columns on desktop', type: 'range', default: 3, min: 2, max: 4, step: 1 },
  {
    id: 'shape',
    label: 'Tile shape',
    type: 'select',
    default: 'landscape',
    options: [
      { value: 'square', label: 'Square' },
      { value: 'portrait', label: 'Portrait' },
      { value: 'landscape', label: 'Landscape' },
    ],
  },
  { id: 'showCount', label: 'Show product counts', type: 'toggle', default: true },
];

const richTextFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: 'About us' },
  {
    id: 'body',
    label: 'Body',
    type: 'richtext',
    default:
      'We started in a garage with one pallet of stock and a label printer. Ten years later we still pack every order ourselves.',
  },
  { id: 'align', label: 'Alignment', type: 'select', default: 'center', options: HEADING_ALIGN_OPTIONS },
  {
    id: 'width',
    label: 'Text width',
    type: 'select',
    default: 'narrow',
    options: [
      { value: 'narrow', label: 'Narrow' },
      { value: 'full', label: 'Full width' },
    ],
  },
];

const imageWithTextFields: SettingField[] = [
  { id: 'image', label: 'Image', type: 'image', default: '' },
  altField('imageAlt'),
  { id: 'heading', label: 'Heading', type: 'text', default: 'Why people keep coming back' },
  {
    id: 'tagline',
    label: 'Tagline',
    type: 'text',
    default: '',
    help: 'One line under the heading, in your accent font.',
  },
  {
    id: 'body',
    label: 'Body',
    type: 'textarea',
    default: 'Real stock counts, honest shipping estimates and a human on the other end of the email.',
  },
  { id: 'ctaLabel', label: 'Button label', type: 'text', default: '' },
  { id: 'ctaHref', label: 'Button link', type: 'text', default: '' },
  { id: 'secondaryLabel', label: 'Second button label', type: 'text', default: '' },
  { id: 'secondaryHref', label: 'Second button link', type: 'text', default: '' },
  {
    id: 'badge',
    label: 'Badge on the image',
    type: 'text',
    default: '',
    help: 'A word or two, such as New.',
  },
  {
    id: 'boxed',
    label: 'Put it on a card',
    type: 'toggle',
    default: false,
  },
  {
    id: 'imageSide',
    label: 'Image position',
    type: 'select',
    default: 'left',
    options: [
      { value: 'left', label: 'Left' },
      { value: 'right', label: 'Right' },
    ],
  },
  {
    id: 'imageRatio',
    label: 'Image shape',
    type: 'select',
    default: 'landscape',
    options: [
      { value: 'square', label: 'Square' },
      { value: 'portrait', label: 'Portrait' },
      { value: 'landscape', label: 'Landscape' },
      { value: 'wide', label: 'Wide' },
    ],
  },
];

const valuePropsFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: '' },
  {
    id: 'items',
    label: 'Items',
    type: 'list',
    itemName: 'item',
    maxItems: 8,
    itemFields: [
      { id: 'icon', label: 'Icon', type: 'icon', default: 'IconSparkles' },
      itemText('title', 'Title'),
      itemText('body', 'Text', 'textarea'),
    ],
    default: [
      { icon: 'IconTruck', title: '[Dispatch speed]', body: '[How fast do orders leave you?]' },
      { icon: 'IconRotateClockwise', title: '[Returns]', body: '[How long, and on what conditions?]' },
      { icon: 'IconShieldCheck', title: '[Your guarantee]', body: '[What is covered, and for how long?]' },
    ],
    help: 'Each item has an icon, a title and a line of copy.',
  },
  { id: 'columns', label: 'Columns on desktop', type: 'range', default: 3, min: 2, max: 4, step: 1 },
  {
    id: 'style',
    label: 'Style',
    type: 'select',
    default: 'plain',
    options: [
      { value: 'plain', label: 'Plain' },
      { value: 'cards', label: 'Cards' },
      { value: 'bar', label: 'Compact bar' },
    ],
  },
];

const testimonialsFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: 'What customers say' },
  {
    id: 'items',
    label: 'Testimonials',
    type: 'list',
    itemName: 'testimonial',
    itemFields: [
      itemText('quote', 'Quote', 'textarea'),
      itemText('author', 'Name'),
      { id: 'rating', label: 'Stars', type: 'range', default: 5, min: 0, max: 5, step: 1 },
    ],
    default: [
      { quote: 'Arrived next morning, exactly as described.', author: 'Dana R.', rating: 5 },
      { quote: 'The only shop I trust for hard-to-find parts.', author: 'Marcus T.', rating: 5 },
      { quote: 'Straight answers on stock. Rare these days.', author: 'Priya K.', rating: 5 },
    ],
  },
  {
    id: 'layout',
    label: 'Layout',
    type: 'select',
    default: 'grid',
    options: [
      { value: 'grid', label: 'Grid' },
      { value: 'carousel', label: 'Carousel' },
      { value: 'single', label: 'One at a time' },
    ],
  },
  { id: 'showRatings', label: 'Show star ratings', type: 'toggle', default: true },
];

const faqFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: 'Questions' },
  {
    id: 'items',
    label: 'Questions',
    type: 'list',
    itemName: 'question',
    maxItems: 20,
    itemFields: [itemText('question', 'Question'), itemText('answer', 'Answer', 'textarea')],
    default: [
      { question: 'How fast do you ship?', answer: '[Your dispatch and delivery times.]' },
      { question: 'Can I return something?', answer: '[Your returns window and conditions.]' },
    ],
  },
  { id: 'openFirst', label: 'Open the first answer', type: 'toggle', default: true },
];

const newsletterFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: 'Get restock alerts' },
  {
    id: 'body',
    label: 'Supporting copy',
    type: 'text',
    default: 'One email when something you want is back in stock. Nothing else.',
  },
  { id: 'buttonLabel', label: 'Button label', type: 'text', default: 'Subscribe' },
  { id: 'placeholder', label: 'Input placeholder', type: 'text', default: 'you@example.com' },
  {
    id: 'background',
    label: 'Background',
    type: 'select',
    default: 'sunken',
    options: [
      { value: 'surface', label: 'Page background' },
      { value: 'sunken', label: 'Inset panel' },
      { value: 'brand', label: 'Brand color' },
      ...EXTRA_BACKGROUND_OPTIONS,
    ],
  },
  {
    id: 'consentText',
    label: 'Consent line',
    type: 'text',
    default: 'Unsubscribe any time.',
  },
];

const blogPostsFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: 'From the journal' },
  { id: 'limit', label: 'Posts shown', type: 'range', default: 3, min: 1, max: 9, step: 1 },
  { id: 'showExcerpt', label: 'Show excerpts', type: 'toggle', default: true },
  { id: 'showDate', label: 'Show dates', type: 'toggle', default: true },
];

const logoBarFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: 'Brands we carry' },
  {
    id: 'logos',
    label: 'Logos',
    type: 'list',
    itemName: 'logo',
    maxItems: 16,
    itemFields: [
      { id: 'image', label: 'Logo', type: 'image', default: '' },
      itemText('name', 'Name'),
      itemText('href', 'Link'),
    ],
    default: [],
    help: 'Each logo has an image and an optional link.',
  },
  { id: 'grayscale', label: 'Desaturate logos', type: 'toggle', default: true },
  { id: 'scroll', label: 'Scroll continuously', type: 'toggle', default: false },
];

const countdownFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: 'Sale ends soon' },
  {
    id: 'endsAt',
    label: 'Ends at',
    // `SettingFieldType` has no `datetime` member yet, so this is declared as
    // text and the customizer renders a real date picker for it (see
    // `controls/registry.ts`). Add `'datetime'` to `SETTING_FIELD_TYPES` and
    // this becomes an ordinary schema entry.
    type: 'datetime',
    default: '',
    help: 'The section hides itself once this passes.',
  },
  { id: 'ctaLabel', label: 'Button label', type: 'text', default: 'Shop the sale' },
  { id: 'ctaHref', label: 'Button link', type: 'text', default: '/products' },
  {
    id: 'background',
    label: 'Background',
    type: 'select',
    default: 'brand',
    options: [
      { value: 'surface', label: 'Page background' },
      { value: 'sunken', label: 'Inset panel' },
      { value: 'brand', label: 'Brand color' },
      ...EXTRA_BACKGROUND_OPTIONS,
    ],
  },
  { id: 'hideWhenExpired', label: 'Hide when the timer runs out', type: 'toggle', default: true },
];

const galleryFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: 'Gallery' },
  {
    id: 'images',
    label: 'Images',
    type: 'list',
    itemName: 'image',
    maxItems: 24,
    itemFields: [
      { id: 'image', label: 'Image', type: 'image', default: '' },
      itemText('alt', 'Image description'),
      itemText('caption', 'Caption'),
      itemText('href', 'Link'),
    ],
    default: [1, 2, 3].map(() => ({
      image: '',
      alt: '',
      caption: '[What this picture shows]',
      href: '',
    })),
    help: 'Describe each picture for shoppers who cannot see it.',
  },
  {
    id: 'layout',
    label: 'Layout',
    type: 'select',
    default: 'grid',
    options: [
      { value: 'grid', label: 'Grid' },
      { value: 'masonry', label: 'Masonry' },
      { value: 'strip', label: 'Sideways strip' },
    ],
  },
  { id: 'columns', label: 'Columns on desktop', type: 'range', default: 3, min: 2, max: 5, step: 1 },
  {
    id: 'shape',
    label: 'Image shape',
    type: 'select',
    default: 'square',
    options: [
      { value: 'original', label: 'As uploaded' },
      { value: 'square', label: 'Square' },
      { value: 'portrait', label: 'Portrait' },
      { value: 'landscape', label: 'Landscape' },
    ],
    visibleWhen: { field: 'layout', in: ['grid', 'strip'] },
  },
  {
    id: 'gap',
    label: 'Space between images',
    type: 'select',
    default: 'medium',
    options: [
      { value: 'none', label: 'None' },
      { value: 'small', label: 'Small' },
      { value: 'medium', label: 'Medium' },
      { value: 'large', label: 'Large' },
    ],
  },
];

const videoFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: '' },
  {
    id: 'videoUrl',
    label: 'Video link',
    type: 'text',
    default: '',
    help: 'A YouTube or Vimeo address, or an https link to an .mp4 or .webm file. Nothing is loaded from YouTube or Vimeo until a shopper presses play.',
  },
  { id: 'poster', label: 'Cover image', type: 'image', default: '', help: 'Shown before the video plays.' },
  { id: 'caption', label: 'Caption', type: 'text', default: '' },
  {
    id: 'shape',
    label: 'Video shape',
    type: 'select',
    default: 'wide',
    options: [
      { value: 'wide', label: 'Widescreen (16:9)' },
      { value: 'square', label: 'Square (1:1)' },
      { value: 'tall', label: 'Vertical (9:16)' },
    ],
  },
];

const columnsFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: '' },
  {
    id: 'items',
    label: 'Columns',
    type: 'list',
    itemName: 'column',
    maxItems: 8,
    itemFields: [
      { id: 'image', label: 'Image', type: 'image', default: '' },
      itemText('alt', 'Image description'),
      { id: 'icon', label: 'Icon', type: 'icon', default: '' },
      itemText('title', 'Heading'),
      itemText('body', 'Text', 'textarea'),
      itemText('linkLabel', 'Link label'),
      itemText('href', 'Link'),
    ],
    default: ['[First point]', '[Second point]', '[Third point]'].map((title) => ({
      image: '',
      alt: '',
      icon: '',
      title,
      body: '[A sentence or two about it.]',
      linkLabel: '',
      href: '',
    })),
  },
  { id: 'columns', label: 'Columns on desktop', type: 'range', default: 3, min: 2, max: 4, step: 1 },
  { id: 'align', label: 'Alignment', type: 'select', default: 'left', options: HEADING_ALIGN_OPTIONS },
  {
    id: 'imageShape',
    label: 'Image shape',
    type: 'select',
    default: 'landscape',
    options: [
      { value: 'landscape', label: 'Landscape' },
      { value: 'square', label: 'Square' },
      { value: 'portrait', label: 'Portrait' },
      { value: 'circle', label: 'Circle' },
    ],
  },
];

const comparisonFields: SettingField[] = [
  { id: 'heading', label: 'Heading', type: 'text', default: 'Compare' },
  {
    id: 'caption',
    label: 'Table description',
    type: 'text',
    default: '',
    help: 'Says what is being compared. Screen readers announce it; the heading is used when blank.',
  },
  {
    id: 'columns',
    label: 'Things compared',
    type: 'list',
    itemName: 'column',
    maxItems: 4,
    itemFields: [
      itemText('name', 'Name'),
      { id: 'highlight', label: 'Highlight this column', type: 'toggle', default: false },
    ],
    default: [
      { name: '[Option one]', highlight: true },
      { name: '[Option two]', highlight: false },
    ],
  },
  {
    id: 'rows',
    label: 'Rows',
    type: 'list',
    itemName: 'row',
    maxItems: 20,
    itemFields: [
      itemText('label', 'What is compared'),
      itemText('cell1', 'First column'),
      itemText('cell2', 'Second column'),
      itemText('cell3', 'Third column'),
      itemText('cell4', 'Fourth column'),
    ],
    default: [
      { label: '[A feature]', cell1: 'yes', cell2: 'no', cell3: '', cell4: '' },
      { label: '[A measurement]', cell1: '[Value]', cell2: '[Value]', cell3: '', cell4: '' },
    ],
    help: 'Type yes or no in a cell to show a tick or a cross.',
  },
];

/** Every section type the storefront can render, keyed by type. */
export const SECTION_REGISTRY: Record<SectionType, SectionDefinition> = {
  hero: {
    type: 'hero',
    label: 'Hero',
    icon: 'IconLayoutNavbarExpand',
    description: 'The first thing a visitor sees: a headline, a line of copy and a call to action.',
    maxPerPage: 2,
    ...schemaFor('hero', heroFields),
  },
  'featured-collection': {
    type: 'featured-collection',
    label: 'Featured products',
    icon: 'IconLayoutGrid',
    description: 'A grid of products pulled from a collection, or hand-picked.',
    maxPerPage: 6,
    ...schemaFor('featured-collection', featuredCollectionFields),
  },
  'collection-grid': {
    type: 'collection-grid',
    label: 'Collection grid',
    icon: 'IconCategory',
    description: 'Category tiles that send visitors into the right part of the catalogue.',
    maxPerPage: 3,
    ...schemaFor('collection-grid', collectionGridFields),
  },
  'rich-text': {
    type: 'rich-text',
    label: 'Text',
    icon: 'IconTypography',
    description: 'A block of formatted copy. Good for a story, a policy or a promise.',
    maxPerPage: 6,
    ...schemaFor('rich-text', richTextFields),
  },
  'image-with-text': {
    type: 'image-with-text',
    label: 'Image with text',
    icon: 'IconLayoutColumns',
    description: 'A photo beside a paragraph. The workhorse of a good home page.',
    maxPerPage: 6,
    ...schemaFor('image-with-text', imageWithTextFields),
  },
  'value-props': {
    type: 'value-props',
    label: 'Value props',
    icon: 'IconBadges',
    description: 'Three or four short reasons to buy here rather than somewhere else.',
    maxPerPage: 3,
    ...schemaFor('value-props', valuePropsFields),
  },
  testimonials: {
    type: 'testimonials',
    label: 'Testimonials',
    icon: 'IconQuote',
    description: 'Customer quotes, with optional star ratings.',
    maxPerPage: 2,
    ...schemaFor('testimonials', testimonialsFields),
  },
  faq: {
    type: 'faq',
    label: 'FAQ',
    icon: 'IconHelpCircle',
    description: 'Accordion of questions. Answers the objections that stop a checkout.',
    maxPerPage: 2,
    ...schemaFor('faq', faqFields),
  },
  newsletter: {
    type: 'newsletter',
    label: 'Newsletter',
    icon: 'IconMail',
    description: 'Email capture with a single field and one clear promise.',
    maxPerPage: 2,
    ...schemaFor('newsletter', newsletterFields),
  },
  'blog-posts': {
    type: 'blog-posts',
    label: 'Blog posts',
    icon: 'IconArticle',
    description: 'The most recent posts from your blog.',
    maxPerPage: 2,
    ...schemaFor('blog-posts', blogPostsFields),
  },
  'logo-bar': {
    type: 'logo-bar',
    label: 'Logo bar',
    icon: 'IconBuildingStore',
    description: 'A row of brand or partner logos. Borrowed credibility.',
    maxPerPage: 2,
    ...schemaFor('logo-bar', logoBarFields),
  },
  countdown: {
    type: 'countdown',
    label: 'Countdown',
    icon: 'IconClockHour4',
    description: 'A timer for a sale or a drop. Hides itself once the deadline passes.',
    maxPerPage: 1,
    ...schemaFor('countdown', countdownFields),
  },
  gallery: {
    type: 'gallery',
    label: 'Gallery',
    icon: 'IconPhoto',
    description: 'Several pictures in a grid, a masonry wall or a strip shoppers swipe.',
    maxPerPage: 4,
    ...schemaFor('gallery', galleryFields),
  },
  video: {
    type: 'video',
    label: 'Video',
    icon: 'IconPlayerPlay',
    description: 'A YouTube, Vimeo or video file, played only when the shopper asks.',
    maxPerPage: 4,
    ...schemaFor('video', videoFields),
  },
  columns: {
    type: 'columns',
    label: 'Columns',
    icon: 'IconColumns3',
    description: 'Two to four side-by-side blocks, each with a picture or icon, words and a link.',
    maxPerPage: 6,
    ...schemaFor('columns', columnsFields),
  },
  comparison: {
    type: 'comparison',
    label: 'Comparison table',
    icon: 'IconTable',
    description: 'Set options side by side, row by row.',
    maxPerPage: 2,
    ...schemaFor('comparison', comparisonFields),
  },
};

/** The registry as an array, in the order the "add section" menu should list it. */
export const SECTION_LIST: SectionDefinition[] = SECTION_TYPES.map(
  (type) => SECTION_REGISTRY[type],
);

/**
 * Whether a field's control would have any effect given its siblings' values.
 * @param field - The field descriptor
 * @param values - The section's current settings
 * @param schema - The full schema, for the default of a sibling never saved
 * @returns True when the control should be shown
 */
export function isFieldVisible(
  field: SettingField,
  values: Record<string, unknown>,
  schema: readonly SettingField[],
): boolean {
  const condition = field.visibleWhen;
  if (!condition) return true;
  const current =
    values[condition.field] ?? schema.find((entry) => entry.id === condition.field)?.default;
  return typeof current === 'string' && condition.in.includes(current);
}

/**
 * Look up a section definition.
 * @param type - Candidate section type
 * @returns The definition, or undefined for unknown types
 */
export function getSectionDefinition(type: string): SectionDefinition | undefined {
  return Object.prototype.hasOwnProperty.call(SECTION_REGISTRY, type)
    ? SECTION_REGISTRY[type as SectionType]
    : undefined;
}

/**
 * Type guard for section types arriving off the wire.
 * @param type - Candidate value
 * @returns True when the value is a known section type
 */
export function isSectionType(type: unknown): type is SectionType {
  return typeof type === 'string' && Object.prototype.hasOwnProperty.call(SECTION_REGISTRY, type);
}

/**
 * Create a section instance with its defaults applied.
 *
 * Ids are derived from the type plus a caller-supplied suffix rather than a
 * random value, so `defaultSections()` stays deterministic and diffable.
 *
 * @param type - Section type
 * @param suffix - Unique suffix for the id
 * @param overrides - Settings to merge over the defaults
 * @returns A ready-to-persist section
 */
export function createSection(
  type: SectionType,
  suffix: string,
  overrides: Record<string, unknown> = {},
): Section {
  const definition = SECTION_REGISTRY[type];
  return {
    id: `${type}-${suffix}`,
    type,
    enabled: true,
    settings: { ...definition.defaultSettings, ...overrides },
  };
}

/**
 * The section list a brand-new store starts with.
 *
 * Every setting is pre-filled with copy that reads as intentional, so a merchant
 * who signs up and publishes without touching the customizer still gets a
 * storefront that looks designed rather than empty.
 *
 * @returns A fresh, ordered section list
 */
export function defaultSections(): Section[] {
  return [
    createSection('hero', '1', {
      eyebrow: 'New arrivals',
      heading: '[Your headline]',
      subheading:
        'Live inventory straight from our warehouse, so what you see is genuinely on the shelf.',
      primaryLabel: 'Shop all products',
      primaryHref: '/products',
      layout: 'split',
      height: 'medium',
    }),
    createSection('value-props', '1', {
      style: 'bar',
    }),
    createSection('featured-collection', '1', {
      heading: 'Best sellers',
      subheading: 'What people are actually buying this month.',
      limit: 8,
      columns: 4,
    }),
    createSection('image-with-text', '1', {
      heading: 'Run by people who pack the boxes',
      body:
        '[Two or three sentences on who you are and why someone should buy from you.]',
      imageSide: 'left',
    }),
    createSection('collection-grid', '1', {
      heading: 'Shop by category',
      limit: 6,
      columns: 3,
    }),
    createSection('testimonials', '1'),
    createSection('newsletter', '1'),
  ];
}

/**
 * Drop unknown or malformed sections and clamp per-type instance limits.
 *
 * One bad section must never blank a merchant's storefront (spec section 8), so
 * this fails soft: it returns whatever is valid and reports what it dropped.
 *
 * @param sections - Raw sections, typically from JSONB
 * @returns The usable sections plus a list of problems found
 */
export function normalizeSections(sections: unknown): {
  sections: Section[];
  problems: string[];
} {
  const problems: string[] = [];
  if (!Array.isArray(sections)) {
    return { sections: [], problems: ['Sections payload was not an array.'] };
  }

  const counts = new Map<SectionType, number>();
  const seenIds = new Set<string>();
  const out: Section[] = [];

  for (const [index, raw] of sections.entries()) {
    if (typeof raw !== 'object' || raw === null) {
      problems.push(`Section ${index} is not an object.`);
      continue;
    }
    const candidate = raw as Partial<Section>;
    if (!isSectionType(candidate.type)) {
      problems.push(`Section ${index} has unknown type "${String(candidate.type)}".`);
      continue;
    }
    const definition = SECTION_REGISTRY[candidate.type];
    const used = counts.get(candidate.type) ?? 0;
    if (used >= definition.maxPerPage) {
      problems.push(
        `Dropped an extra "${definition.label}" section: the limit is ${definition.maxPerPage} per page.`,
      );
      continue;
    }

    let id = typeof candidate.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(candidate.id)
      ? candidate.id
      : `${candidate.type}-${index + 1}`;
    while (seenIds.has(id)) id = `${id}-${index + 1}`;
    seenIds.add(id);

    counts.set(candidate.type, used + 1);
    out.push({
      id,
      type: candidate.type,
      enabled: candidate.enabled !== false,
      settings: {
        ...definition.defaultSettings,
        ...(typeof candidate.settings === 'object' && candidate.settings !== null
          ? candidate.settings
          : {}),
      },
    });
  }

  return { sections: out, problems };
}

/* ------------------------------------------------------------------ *
 * Settings coercion
 * ------------------------------------------------------------------ */

/**
 * Caps applied to any setting value that did not come from this codebase.
 *
 * These are deliberately generous for a human and restrictive for a machine: a
 * merchant will never write a 2,000-character supporting line, and a language
 * model asked for one occasionally writes an essay.
 */
export const SETTING_LIMITS = {
  /** Single-line fields. */
  text: 300,
  /** Multi-line prose. */
  textarea: 2_000,
  /** Rich text, which is sanitised separately before it reaches the DOM. */
  richtext: 20_000,
  /** Items in a repeatable list setting (value props, testimonials, FAQ). */
  listItems: 12,
  /** Hand-picked products on one section. */
  productList: 24,
} as const;

/** Hex colours the colour engine can do maths on. */
const HEX_SETTING = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

/** Strings a spreadsheet, a form post or a language model uses for `true`. */
const TRUTHY = new Set(['true', 'yes', 'y', '1', 'on']);
const FALSY = new Set(['false', 'no', 'n', '0', 'off']);

/**
 * Coerce a value to a boolean, accepting the strings machines actually send.
 * @param value - Raw value
 * @param fallback - Value to use when `value` is not recognisably boolean
 * @returns A boolean
 */
function coerceToggle(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const key = value.trim().toLowerCase();
    if (TRUTHY.has(key)) return true;
    if (FALSY.has(key)) return false;
  }
  return fallback;
}

/**
 * Coerce a value into a field's numeric range, clamping and snapping to step.
 *
 * Clamping rather than rejecting matters: "12 columns" is a plausible thing to
 * ask for and a broken thing to render, and the merchant is better served by a
 * grid at the maximum the design supports than by silently getting the default.
 *
 * @param value - Raw value
 * @param field - The range field descriptor
 * @returns A number within the field's bounds
 */
function coerceRange(value: unknown, field: SettingField): number {
  const fallback = typeof field.default === 'number' ? field.default : 0;
  const raw = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  if (!Number.isFinite(raw)) return fallback;

  const min = typeof field.min === 'number' ? field.min : -Infinity;
  const max = typeof field.max === 'number' ? field.max : Infinity;
  let out = Math.min(Math.max(raw, min), max);

  if (typeof field.step === 'number' && field.step > 0 && Number.isFinite(min)) {
    out = min + Math.round((out - min) / field.step) * field.step;
    out = Math.min(Math.max(out, min), max);
  }
  // Guard against a step that lands on a float such as 3.0000000000000004.
  return Number.isInteger(field.step ?? 1) ? Math.round(out) : out;
}

/**
 * Trim a string and cap its length, returning null when it is not a string.
 * @param value - Raw value
 * @param max - Maximum length after trimming
 * @returns The capped string, or null
 */
function asCappedString(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  return value.trim().slice(0, max);
}

/**
 * Coerce an image setting, rejecting anything that is not a safe URL or path.
 *
 * Image fields end up in `src`, where a `javascript:` or `data:` value is an
 * XSS vector rather than a broken picture.
 *
 * @param value - Raw value
 * @returns A safe URL or path, or the empty string
 */
function coerceImage(value: unknown): string {
  const text = asCappedString(value, 2_048);
  if (!text) return '';
  if (text.length === 0) return '';
  return isSafeNavHref(text) && !/^(?:mailto|tel):/i.test(text) ? text : '';
}

/**
 * Coerce one item of a list against the fields an item has.
 *
 * @param value - Raw item
 * @param fields - The list's `itemFields`
 * @returns An item carrying exactly those fields, or null when there is nothing in it: an empty
 *   item renders as an empty card, which looks broken
 */
function coerceListItem(
  value: unknown,
  fields: readonly SettingField[],
): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    out[field.id] =
      raw[field.id] === undefined ? field.default : coerceSettingValue(raw[field.id], field).value;
  }
  const written = fields.some(
    (field) =>
      field.type !== 'icon' && typeof out[field.id] === 'string' && String(out[field.id]).trim(),
  );
  return written ? out : null;
}

/**
 * Coerce one setting value against its field descriptor.
 *
 * Returns the field's default whenever the supplied value cannot be made legal,
 * because a section rendering its default is a design choice the merchant can
 * see and change, while a section carrying an illegal value is a bug they
 * cannot.
 *
 * @param value - Raw value from an untrusted source
 * @param field - The field descriptor from the section's settings schema
 * @returns A value the renderer can use
 */
function coerceSettingValue(
  value: unknown,
  field: SettingField,
): { value: unknown; corrected: boolean } {
  switch (field.type) {
    case 'list': {
      if (!Array.isArray(value)) return { value: field.default, corrected: true };
      const items = value
        .map((entry) => coerceListItem(entry, field.itemFields ?? []))
        .filter((entry): entry is Record<string, unknown> => entry !== null)
        .slice(0, field.maxItems ?? SETTING_LIMITS.listItems);
      // An empty list means the merchant deleted every item, which is legitimate;
      // an unusable list means the payload was wrong, and the default is kinder.
      if (value.length > 0 && items.length === 0) return { value: field.default, corrected: true };
      return { value: items, corrected: items.length !== value.length };
    }
    case 'icon': {
      const text = asCappedString(value, 64);
      return text && /^Icon[A-Za-z0-9]+$/.test(text)
        ? { value: text, corrected: false }
        : { value: field.default, corrected: true };
    }
    case 'select': {
      const allowed = new Set((field.options ?? []).map((option) => option.value));
      const text = asCappedString(value, SETTING_LIMITS.text);
      return text !== null && allowed.has(text)
        ? { value: text, corrected: false }
        : { value: field.default, corrected: true };
    }
    case 'toggle': {
      const fallback = field.default === true;
      const coerced = coerceToggle(value, fallback);
      return { value: coerced, corrected: typeof value !== 'boolean' };
    }
    case 'range': {
      const coerced = coerceRange(value, field);
      return { value: coerced, corrected: coerced !== value };
    }
    case 'color': {
      const text = asCappedString(value, 9);
      return text && HEX_SETTING.test(text)
        ? { value: text, corrected: false }
        : { value: field.default, corrected: true };
    }
    case 'image': {
      const coerced = coerceImage(value);
      const supplied = asCappedString(value, 2_048);
      return { value: coerced, corrected: coerced !== supplied };
    }
    case 'richtext':
    case 'textarea': {
      const max = field.type === 'richtext' ? SETTING_LIMITS.richtext : SETTING_LIMITS.textarea;
      const text = asCappedString(value, max);
      if (text === null) return { value: field.default, corrected: true };
      return { value: text, corrected: typeof value === 'string' && value.trim().length > max };
    }
    case 'product-list': {
      if (!Array.isArray(value)) return { value: field.default, corrected: true };
      const kept = value
        .map((entry) => asCappedString(entry, SETTING_LIMITS.text))
        .filter((entry): entry is string => Boolean(entry))
        .slice(0, SETTING_LIMITS.productList);
      return { value: kept, corrected: kept.length !== value.length };
    }
    case 'collection':
    case 'datetime':
    case 'text':
    default: {
      const text = asCappedString(value, SETTING_LIMITS.text);
      if (text === null) return { value: field.default, corrected: true };
      // Fields whose value is a link are held to the same rule as a menu item:
      // a headline cannot smuggle `javascript:` into an anchor's href.
      if (/href$/i.test(field.id) && text.length > 0 && !isSafeNavHref(text)) {
        return { value: field.default, corrected: true };
      }
      const overLong = typeof value === 'string' && value.trim().length > SETTING_LIMITS.text;
      return { value: text, corrected: overLong };
    }
  }
}

/**
 * Validate a settings object against a section type's schema.
 *
 * `normalizeSections` spreads supplied settings over the defaults, which is
 * right for settings this codebase wrote and wrong for settings it did not:
 * `hero.layout: 'centered'` is not a layout this renderer has, and because
 * `Section['settings']` is `Record<string, unknown>` no compiler catches it.
 * That defect shipped once in hand-written page templates; a language model
 * asked to compose a page produces it routinely.
 *
 * Keys the schema does not declare are dropped rather than kept, so an invented
 * setting cannot accumulate in the database and read as supported.
 *
 * @param type - Section type whose schema to validate against
 * @param settings - Raw settings from an untrusted source
 * @returns Legal settings plus a human-readable list of what was corrected
 */
export function coerceSectionSettings(
  type: SectionType,
  settings: unknown,
): { settings: Record<string, unknown>; problems: string[] } {
  const definition = SECTION_REGISTRY[type];
  const problems: string[] = [];
  const raw =
    typeof settings === 'object' && settings !== null && !Array.isArray(settings)
      ? (settings as Record<string, unknown>)
      : {};

  const out: Record<string, unknown> = {};
  for (const field of definition.settingsSchema) {
    if (!(field.id in raw)) {
      out[field.id] = field.default;
      continue;
    }
    const { value, corrected } = coerceSettingValue(raw[field.id], field);
    if (corrected) {
      problems.push(`${definition.label}: "${field.label}" was not usable and was corrected.`);
    }
    out[field.id] = value;
  }

  const declared = new Set(definition.settingsSchema.map((field) => field.id));
  for (const key of Object.keys(raw)) {
    if (!declared.has(key)) {
      problems.push(`${definition.label}: dropped unknown setting "${key}".`);
    }
  }

  return { settings: out, problems };
}
