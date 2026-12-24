/**
 * Three presets built on the dressed card styles: paper, mounted pictures and tickets.
 *
 * Their home pages state nothing as fact, not even in brand voice: sign-up saves these pages for the
 * merchant (`starterSections`), so anything untrue would be in their shop before they had read it.
 */

import { createSection } from './sections';
import type { Section, StorefrontTheme } from './types';

/** Corkboard: paper cards taped to a dark wall. */
export const corkboard: StorefrontTheme = {
  version: 1,
  preset: 'corkboard',
  brand: {
    color: '#f2a65a',
    surface: '#17322e',
    surfaceRaised: '#f7f1e3',
    text: '#f4efe2',
    textMuted: '#b4c9c1',
    border: '#3c5f57',
    success: '#7fd1a0',
    warning: '#f2c14e',
    danger: '#ff9a86',
    scheme: 'dark',
  },
  typography: {
    headingFont: 'bricolage-grotesque',
    bodyFont: 'dm-sans',
    labelFont: 'ibm-plex-mono',
    labelCase: 'uppercase',
    accentFont: 'caveat',
    scale: 'default',
    headingWeight: 700,
    headingCase: 'none',
    headingTracking: -0.015,
  },
  shape: { radius: 'soft', borderWidth: 1, shadow: 'subtle', density: 'default', rules: 'dashed' },
  buttons: { style: 'solid', uppercase: false },
  surfaces: {
    card: { text: '#26312e', accent: '#b3432a', note: '#1f6f63' },
    one: { background: '#f2c879', text: '#2a2a1c' },
    two: { background: '#0f2421' },
  },
  cards: { surface: 'card', style: 'paper', decoration: 'tape', tilt: 'slight' },
  productCard: {
    imageRatio: 'square',
    imageFit: 'cover',
    align: 'left',
    showVendor: false,
    showQuickAdd: true,
    hoverEffect: 'lift',
    showSummary: true,
    summaryStyle: 'accent',
    showStock: false,
    nameSize: 'large',
    badgeStyle: 'stamp',
    imageFrame: 'line',
  },
  header: {
    layout: 'logo-left',
    sticky: false,
    surface: 'two',
    announcement: { text: '', enabled: false },
  },
  footer: { layout: 'columns', showNewsletter: true, surface: 'two' },
  custom: {},
};

/** Plinth: a white room, and pictures in mounts. */
export const plinth: StorefrontTheme = {
  version: 1,
  preset: 'plinth',
  brand: {
    color: '#20201d',
    surface: '#f5f5f1',
    surfaceRaised: '#ffffff',
    text: '#20201d',
    textMuted: '#61615a',
    border: '#d6d6cd',
    success: '#3c6e4d',
    warning: '#8a5a14',
    danger: '#a63a2b',
    scheme: 'light',
  },
  typography: {
    headingFont: 'instrument-serif',
    bodyFont: 'inter',
    scale: 'spacious',
    headingWeight: 500,
    headingCase: 'none',
    headingTracking: -0.01,
  },
  shape: { radius: 'square', borderWidth: 1, shadow: 'none', density: 'roomy', rules: 'solid' },
  buttons: { style: 'outline', uppercase: false },
  surfaces: { one: { background: '#23231f' } },
  cards: { style: 'flat', surface: 'card' },
  productCard: {
    imageRatio: 'portrait',
    imageFit: 'contain',
    align: 'left',
    showVendor: true,
    showQuickAdd: false,
    hoverEffect: 'none',
    showStock: false,
    nameSize: 'large',
    imageFrame: 'mat',
  },
  header: { layout: 'logo-center', sticky: false, announcement: { text: '', enabled: false } },
  footer: { layout: 'minimal', showNewsletter: false },
  custom: {},
};

/** Matinee: every card a ticket stub. */
export const matinee: StorefrontTheme = {
  version: 1,
  preset: 'matinee',
  brand: {
    color: '#c92f3f',
    surface: '#fdf0d9',
    surfaceRaised: '#fffbf2',
    text: '#26153a',
    textMuted: '#695a6e',
    border: '#d9c3a0',
    success: '#2c6e49',
    warning: '#8a5300',
    danger: '#b3261e',
    scheme: 'light',
  },
  typography: {
    headingFont: 'bebas-neue',
    bodyFont: 'archivo',
    labelFont: 'ibm-plex-mono',
    labelCase: 'uppercase',
    accentFont: 'permanent-marker',
    scale: 'spacious',
    headingWeight: 700,
    headingCase: 'uppercase',
    headingTracking: 0.01,
  },
  shape: { radius: 'square', borderWidth: 2, shadow: 'none', density: 'default', rules: 'dashed' },
  buttons: { style: 'solid', uppercase: true },
  surfaces: {
    one: { background: '#2b1a4a', accent: '#f7b733' },
    two: { background: '#f7b733', text: '#26153a' },
  },
  cards: { style: 'ticket', surface: 'card' },
  productCard: {
    imageRatio: 'landscape',
    imageFit: 'cover',
    align: 'left',
    showVendor: false,
    showQuickAdd: true,
    hoverEffect: 'zoom',
    showTag: true,
    nameSize: 'large',
    badgeStyle: 'stamp',
    imageFrame: 'none',
  },
  header: {
    layout: 'logo-left-nav-below',
    sticky: false,
    surface: 'one',
    announcement: { text: '', enabled: false },
  },
  footer: { layout: 'columns', showNewsletter: true, surface: 'one' },
  custom: {},
};

/**
 * Corkboard's home page.
 * @returns The sections, in order
 */
export function corkboardSections(): Section[] {
  return [
    createSection('hero', '1', {
      eyebrow: '[A few words in your own voice]',
      eyebrowStyle: 'accent',
      heading: '[What you make, in one line]',
      subheading: '[Who makes it, and what someone will find here.]',
      primaryLabel: 'See everything',
      primaryHref: '/products',
      layout: 'split',
      height: 'medium',
      headingSize: 'large',
    }),
    createSection('featured-collection', '1', {
      heading: 'On the board',
      subheading: '',
      titleRule: true,
      limit: 6,
      columns: 3,
      showViewAll: true,
      edge: 'torn',
    }),
    createSection('columns', '1', {
      heading: 'How it gets made',
      tone: 'one',
      cardDecoration: 'pin',
      edge: 'torn',
      items: [
        { icon: 'IconSparkles', title: '[It starts with]', body: '[Where an idea comes from.]' },
        { icon: 'IconClock', title: '[Then]', body: '[The part that takes the time.]' },
        { icon: 'IconPackage', title: '[And finally]', body: '[How it reaches someone.]' },
      ],
    }),
    createSection('image-with-text', '1', {
      heading: '[The person behind it]',
      tagline: '[One line they would actually say]',
      body: '[A short paragraph about who you are.]',
      boxed: true,
      imageSide: 'left',
    }),
    createSection('collection-grid', '1', {
      heading: 'Rummage by kind',
      limit: 6,
      columns: 3,
      shape: 'landscape',
      showCount: true,
    }),
  ];
}

/**
 * Plinth's home page.
 * @returns The sections, in order
 */
export function plinthSections(): Section[] {
  return [
    createSection('hero', '1', {
      eyebrow: '',
      heading: '[Your collection, in a phrase]',
      subheading: '[One quiet sentence. The work does the rest.]',
      primaryLabel: 'View the collection',
      primaryHref: '/products',
      layout: 'split',
      height: 'large',
      headingSize: 'large',
      edge: 'line',
    }),
    createSection('featured-collection', '1', {
      heading: 'Current selection',
      subheading: '',
      titleRule: true,
      limit: 6,
      columns: 3,
      showViewAll: true,
      edge: 'line',
    }),
    createSection('rich-text', '1', {
      heading: '',
      body: '[A statement about the work: what it is, and why it looks the way it does.]',
      align: 'center',
      width: 'narrow',
      spaceTop: 'large',
      spaceBottom: 'large',
      edge: 'line',
    }),
    createSection('columns', '1', {
      heading: 'Notes',
      titleRule: true,
      cardDecoration: 'corners',
      items: [
        { icon: '', title: '[Materials]', body: '[What it is made from.]' },
        { icon: '', title: '[Editions]', body: '[How many there are, if that matters.]' },
        { icon: '', title: '[Care]', body: '[How to look after it.]' },
      ],
    }),
  ];
}

/**
 * Matinee's home page.
 * @returns The sections, in order
 */
export function matineeSections(): Section[] {
  return [
    createSection('hero', '1', {
      eyebrow: '[Now showing]',
      eyebrowStyle: 'accent',
      heading: '[The headline act]',
      subheading: '[What is on, and why they should not miss it.]',
      primaryLabel: 'See the line-up',
      primaryHref: '/products',
      layout: 'overlay',
      height: 'large',
      width: 'full',
      background: 'one',
      overlayStyle: 'fade',
      headingSize: 'display',
      edge: 'zigzag',
    }),
    createSection('featured-collection', '1', {
      heading: 'The line-up',
      subheading: '',
      titleSize: 'display',
      limit: 8,
      columns: 4,
      showViewAll: true,
      edge: 'zigzag',
    }),
    createSection('value-props', '1', {
      heading: 'House rules',
      titleSize: 'display',
      style: 'cards',
      columns: 3,
      tone: 'two',
      edge: 'zigzag',
      items: [
        { icon: 'IconTag', title: '[Rule one]', body: '[Something worth knowing before they buy.]' },
        { icon: 'IconPackage', title: '[Rule two]', body: '[Something worth knowing about delivery.]' },
        { icon: 'IconSparkles', title: '[Rule three]', body: '[Something only you would say.]' },
      ],
    }),
    createSection('collection-grid', '1', {
      heading: 'Pick a row',
      titleSize: 'display',
      limit: 6,
      columns: 3,
      shape: 'landscape',
      showCount: true,
    }),
    createSection('newsletter', '1', {
      heading: 'Hear about the next one',
      body: '[What you will write about, and how often.]',
      buttonLabel: 'Sign me up',
      background: 'one',
    }),
  ];
}
