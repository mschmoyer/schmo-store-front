/**
 * The hero's opt-in composition settings.
 *
 * Two promises are held here. A hero saved before the settings existed must
 * render the same markup it always did, because it is on somebody's live shop.
 * And every value the customizer offers must actually change something.
 */

import * as React from 'react';
import { render } from '@testing-library/react';

import {
  SECTION_REGISTRY,
  coerceSectionSettings,
  normalizeSections,
  resolveTheme,
  saveDraftBodySchema,
} from '@/lib/storefront-theme';

import { Hero } from '../Hero';
import type { SectionContext } from '../types';

const ctx = {
  store: { storeSlug: 'shop', storeName: 'A Shop', heroTitle: '', heroDescription: '', heroImageUrl: null },
  theme: resolveTheme({ surfaces: { one: { background: '#f7f0e0' }, two: { background: '#123456' } } }),
  categories: [],
  isPreview: false,
} as unknown as SectionContext;

/** Everything a hero could carry before the composition settings were added. */
const BEFORE = {
  eyebrow: 'Eyebrow',
  heading: 'Headline',
  subheading: 'Supporting copy',
  primaryLabel: 'Shop',
  primaryHref: '/products',
  secondaryLabel: 'About',
  secondaryHref: '/pages/about',
  image: '/demo/hero/artisan-craft.svg',
  layout: 'split',
  height: 'medium',
  align: 'left',
  overlayOpacity: 35,
};

/**
 * Render a hero through the same normalisation a stored section goes through.
 * @param settings - Settings as they sit in the database
 * @returns The rendered container
 */
function hero(settings: Record<string, unknown>): HTMLElement {
  const { sections } = normalizeSections([{ id: 'hero-1', type: 'hero', enabled: true, settings }]);
  return render(<Hero section={sections[0]} ctx={ctx} />).container;
}

/** Class names present anywhere in a tree. */
const classes = (root: HTMLElement): string[] =>
  [...root.querySelectorAll('[class]')].flatMap((node) => [...node.classList]);

describe('a hero saved before the composition settings existed', () => {
  it.each(['split', 'overlay', 'text-only'])('renders %s without any of the new rules', (layout) => {
    const root = hero({ ...BEFORE, layout });
    const known = new Set([
      'hero', 'band', 'bandTight', 'bandSurface', 'container', 'eyebrow', 'btn', 'btnLarge',
      'btnSecondary', 'heroSplit', 'heroMedia', 'heroOverlay', 'heroOverlayImage', 'heroScrim',
      'heroPlain', 'heroPlainStart', 'heroCopy', 'heroCopyCenter', 'heroEyebrow', 'heroLead',
      'heroActions', 'heroHeading', 'heightSmall', 'heightMedium', 'heightLarge',
    ]);
    expect(classes(root).filter((name) => !known.has(name))).toEqual([]);
    expect(root.querySelector('h1')?.parentElement?.getAttribute('style')).toBeNull();
  });

  it('is backfilled with defaults that render the same as leaving them out', () => {
    for (const layout of ['split', 'overlay', 'text-only']) {
      const defaults = SECTION_REGISTRY.hero.defaultSettings;
      expect(hero({ ...defaults, ...BEFORE, layout }).innerHTML).toBe(
        hero({ ...BEFORE, layout }).innerHTML,
      );
    }
  });
});

describe('the composition settings', () => {
  const schema = SECTION_REGISTRY.hero.settingsSchema;

  it('render every option they offer, and each differently', () => {
    for (const id of ['layout', 'width', 'background', 'headingSize', 'imageFrame', 'imageFocus', 'overlayStyle']) {
      const field = schema.find((entry) => entry.id === id)!;
      const layout = id === 'overlayStyle' ? 'overlay' : 'split';
      const looks = field.options!.map((option) =>
        hero({ ...BEFORE, layout, [id]: option.value }).innerHTML,
      );
      expect(new Set(looks).size).toBe(field.options!.length);
    }
  });

  it('survive the save schema and coercion unchanged', () => {
    const settings = {
      ...BEFORE,
      layout: 'panel',
      width: 'full',
      background: 'brand',
      headingSize: 'display',
      imageFrame: 'cutout',
      imageFocus: 'right',
      overlayStyle: 'fade',
    };
    const wire = { sections: [{ id: 'hero-1', type: 'hero', enabled: true, settings }] };
    const parsed = saveDraftBodySchema.parse(JSON.parse(JSON.stringify(wire)));
    expect(parsed.sections?.[0].settings).toEqual(settings);
    expect(coerceSectionSettings('hero', settings)).toEqual({
      settings: { ...SECTION_REGISTRY.hero.defaultSettings, ...settings },
      problems: [],
    });
  });

  it('fall back instead of breaking when a stored value is unknown', () => {
    const odd = { width: 'huge', background: 'constructor', headingSize: 9, imageFocus: 'constructor' };
    expect(hero({ ...BEFORE, ...odd }).innerHTML).toBe(hero(BEFORE).innerHTML);
  });

  it('keep one h1 and a decorative image in every layout', () => {
    for (const layout of ['split', 'overlay', 'panel', 'text-only']) {
      const root = hero({ ...BEFORE, layout, width: 'full', background: 'brand' });
      expect(root.querySelectorAll('h1')).toHaveLength(1);
      for (const image of root.querySelectorAll('img')) expect(image).toHaveAttribute('alt', '');
    }
  });

  it('degrade to text only when a layout has no picture to use', () => {
    const root = hero({ ...BEFORE, layout: 'panel', image: '', width: 'full' });
    expect(root.querySelector('img')).toBeNull();
    expect(classes(root)).toContain('heroPlain');
  });

  it('size an oversized headline to its longest unbreakable word', () => {
    const word = (heading: string): string | undefined =>
      hero({ ...BEFORE, heading, headingSize: 'display' })
        .querySelector('h1')
        ?.parentElement?.style.getPropertyValue('--_word');
    expect(word('Extraordinary sound')).toBe('13');
    expect(word('Hand-thrown pots')).toBe('6');
  });
});

describe('sample copy', () => {
  it('still gives way to the shop\'s name in a shop that saved the old wording', () => {
    const marquee = {
      ...ctx,
      theme: resolveTheme({ preset: 'marquee' }),
    } as SectionContext;
    const { sections } = normalizeSections([
      {
        id: 'hero-1',
        type: 'hero',
        enabled: true,
        settings: { ...BEFORE, heading: 'The Autumn Edit', subheading: 'Eighteen pieces. Cut once, in a mill we have used for nine years.' },
      },
    ]);
    const root = render(<Hero section={sections[0]} ctx={marquee} />).container;
    expect(root.querySelector('h1')).toHaveTextContent('A Shop');
    expect(root).not.toHaveTextContent('Eighteen');
  });
});
