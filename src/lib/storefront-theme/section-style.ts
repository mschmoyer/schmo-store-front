/**
 * The settings every section shares: its colour, its spacing, its heading, an image behind it, how
 * its cards are dressed, and which devices show it.
 *
 * Every default means "as this section has always looked". Stored sections are backfilled from
 * these, so changing one restyles live shops.
 */

import type { SectionType, SettingField, SettingFieldOption } from './types';

/** Section types made of cards, or that can be put on one. */
const CARD_SECTIONS: readonly SectionType[] = [
  'featured-collection',
  'collection-grid',
  'image-with-text',
  'value-props',
  'testimonials',
  'faq',
  'blog-posts',
  'gallery',
  'columns',
  'comparison',
];

/** These choose their colour with the `background` field they already had. */
const OWN_BACKGROUND: readonly SectionType[] = ['newsletter', 'countdown'];

/** Section colours offered on top of the ones a section already had. */
export const EXTRA_BACKGROUND_OPTIONS: SettingFieldOption[] = [
  { value: 'card', label: 'Card color' },
  { value: 'one', label: 'Surface one' },
  { value: 'two', label: 'Surface two' },
];

const AS_DESIGNED: SettingFieldOption = { value: 'default', label: 'Standard' };
const SHOP_STYLE: SettingFieldOption = { value: 'theme', label: 'Same as the shop' };

const SPACE_OPTIONS: SettingFieldOption[] = [
  AS_DESIGNED,
  { value: 'none', label: 'None' },
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

const TONE: SettingField = {
  id: 'tone',
  group: 'style',
  label: 'Section color',
  type: 'select',
  default: 'default',
  options: [
    AS_DESIGNED,
    { value: 'page', label: 'Page background' },
    { value: 'sunken', label: 'Inset panel' },
    { value: 'card', label: 'Card color' },
    { value: 'brand', label: 'Brand color' },
    { value: 'one', label: 'Surface one' },
    { value: 'two', label: 'Surface two' },
  ],
  help: 'Text and buttons adjust so they stay readable. Set your own two colors under Theme, Surfaces.',
};

const HEADING: SettingField[] = [
  {
    id: 'titleSize',
    group: 'style',
    label: 'Heading size',
    type: 'select',
    default: 'default',
    options: [
      AS_DESIGNED,
      { value: 'small', label: 'Small' },
      { value: 'large', label: 'Large' },
      { value: 'display', label: 'Display' },
    ],
  },
  {
    id: 'titleAlign',
    group: 'style',
    label: 'Heading alignment',
    type: 'select',
    default: 'default',
    options: [
      AS_DESIGNED,
      { value: 'left', label: 'Left' },
      { value: 'center', label: 'Center' },
    ],
  },
];

const RULE: SettingField = {
  id: 'titleRule',
  group: 'style',
  label: 'Line beside the heading',
  type: 'toggle',
  default: false,
};

const WIDTH: SettingField = {
  id: 'bandWidth',
  group: 'style',
  label: 'Content width',
  type: 'select',
  default: 'default',
  options: [
    AS_DESIGNED,
    { value: 'narrow', label: 'Narrow' },
    { value: 'normal', label: 'Normal' },
    { value: 'wide', label: 'Wide' },
    { value: 'full', label: 'Edge to edge' },
  ],
};

const FRAME: SettingField[] = [
  {
    id: 'spaceTop',
    group: 'style',
    label: 'Space above',
    type: 'select',
    default: 'default',
    options: SPACE_OPTIONS,
  },
  {
    id: 'spaceBottom',
    group: 'style',
    label: 'Space below',
    type: 'select',
    default: 'default',
    options: SPACE_OPTIONS,
  },
  {
    id: 'edge',
    group: 'style',
    label: 'Bottom edge',
    type: 'select',
    default: 'none',
    options: [
      { value: 'none', label: 'Straight' },
      { value: 'line', label: 'Dividing line' },
      { value: 'slant', label: 'Slant' },
      { value: 'wave', label: 'Wave' },
      { value: 'zigzag', label: 'Zigzag' },
      { value: 'torn', label: 'Torn paper' },
    ],
    help: 'Shapes show best between two sections of different colors.',
  },
];

const withImage = { field: 'bandImageFit', in: ['cover', 'tile'] };

const IMAGE: SettingField[] = [
  {
    id: 'bandImageFit',
    group: 'background',
    label: 'Image behind this section',
    type: 'select',
    default: 'none',
    options: [
      { value: 'none', label: 'None' },
      { value: 'cover', label: 'Fill the section' },
      { value: 'tile', label: 'Repeat' },
    ],
  },
  {
    id: 'bandImage',
    group: 'background',
    label: 'Image',
    type: 'image',
    default: '',
    visibleWhen: withImage,
  },
  {
    id: 'bandImageFocus',
    group: 'background',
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
    visibleWhen: { field: 'bandImageFit', in: ['cover'] },
  },
  {
    id: 'bandVeil',
    group: 'background',
    label: 'Fade into the section color',
    type: 'range',
    default: 60,
    min: 0,
    max: 95,
    step: 5,
    help: 'It never goes so low that your text stops being readable.',
    visibleWhen: withImage,
  },
];

const STICKER: SettingField[] = [
  {
    id: 'sticker',
    group: 'background',
    label: 'Picture in the margin',
    type: 'image',
    default: '',
    help: 'Best with a cut-out on a clear background. It hangs beside the content on wide screens and hides where there is no room.',
  },
  {
    id: 'stickerSide',
    group: 'background',
    label: 'Picture side',
    type: 'select',
    default: 'right',
    options: [
      { value: 'left', label: 'Left' },
      { value: 'right', label: 'Right' },
    ],
  },
  {
    id: 'stickerSize',
    group: 'background',
    label: 'Picture size',
    type: 'select',
    default: 'medium',
    options: [
      { value: 'small', label: 'Small' },
      { value: 'medium', label: 'Medium' },
      { value: 'large', label: 'Large' },
    ],
  },
];

const CARDS: SettingField[] = [
  {
    id: 'cardStyle',
    group: 'cards',
    label: 'Card style',
    type: 'select',
    default: 'theme',
    options: [
      SHOP_STYLE,
      { value: 'flat', label: 'Flat' },
      { value: 'outline', label: 'Outline' },
      { value: 'raised', label: 'Raised' },
      { value: 'paper', label: 'Paper' },
      { value: 'ticket', label: 'Ticket' },
    ],
  },
  {
    id: 'cardSurface',
    group: 'cards',
    label: 'Card color',
    type: 'select',
    default: 'theme',
    options: [
      SHOP_STYLE,
      { value: 'card', label: 'Card color' },
      { value: 'brand', label: 'Brand color' },
      { value: 'one', label: 'Surface one' },
      { value: 'two', label: 'Surface two' },
    ],
  },
  {
    id: 'cardDecoration',
    group: 'cards',
    label: 'Card decoration',
    type: 'select',
    default: 'theme',
    options: [
      SHOP_STYLE,
      { value: 'none', label: 'None' },
      { value: 'tape', label: 'Tape' },
      { value: 'pin', label: 'Pin' },
      { value: 'corners', label: 'Corner marks' },
    ],
  },
  {
    id: 'cardTilt',
    group: 'cards',
    label: 'Card angle',
    type: 'select',
    default: 'theme',
    options: [
      SHOP_STYLE,
      { value: 'none', label: 'Straight' },
      { value: 'slight', label: 'Slightly tilted' },
    ],
  },
];

const DEVICES: SettingField = {
  id: 'hideOn',
  group: 'devices',
  label: 'Show this section',
  type: 'select',
  default: 'never',
  options: [
    { value: 'never', label: 'On every device' },
    { value: 'desktop', label: 'On phones only' },
    { value: 'phone', label: 'On tablets and computers only' },
  ],
};

const KICKER: SettingField = {
  id: 'kicker',
  label: 'Small label above the heading',
  type: 'text',
  default: '',
};

const INTRO: SettingField = {
  id: 'intro',
  label: 'Line under the heading',
  type: 'textarea',
  default: '',
};

/**
 * The shared fields for one section type.
 *
 * @param type - The section type
 * @param own - The type's own fields, so nothing it already has is offered twice
 * @returns Fields to append to its settings schema
 */
export function sharedSectionFields(
  type: SectionType,
  own: readonly SettingField[],
): SettingField[] {
  // The hero composes its own ground, heading and image; the rest of the set would fight it.
  if (type === 'hero') return [...FRAME, ...STICKER, DEVICES];

  const has = (id: string): boolean => own.some((field) => field.id === id);
  return [
    ...(has('eyebrow') ? [] : [KICKER]),
    ...(has('subheading') || has('body') ? [] : [INTRO]),
    ...(OWN_BACKGROUND.includes(type) ? [] : [TONE]),
    WIDTH,
    ...HEADING,
    RULE,
    ...FRAME,
    ...IMAGE,
    ...STICKER,
    ...(CARD_SECTIONS.includes(type) ? CARDS : []),
    DEVICES,
  ];
}
