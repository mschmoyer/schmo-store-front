/**
 * What shoppers get when a merchant has not finished, and what no one gets.
 */

import { PAGE_TEMPLATE_IDS, pageTemplateSections } from '../page-templates';
import { PRESET_IDS, presetSections } from '../presets';
import {
  isSampleHeroCopy,
  isUnfilledPrompt,
  retiredSamplesIn,
  shopperSections,
  withoutRetiredSamples,
} from '../samples';
import { createSection, defaultSections, normalizeSections } from '../sections';
import { SECTION_TYPES, type Section, type SectionType } from '../types';
// Every sample with copy in it that a version before 3.26.0 could save into a shop, from the git history.
import retired from './fixtures/retired-samples.json';

interface Saved {
  type: SectionType;
  settings: Record<string, unknown>;
}

/** One of each section, as the editor adds it. */
const newSections = SECTION_TYPES.map((type) => createSection(type, type));

/** Every string a page would render, outside addresses and option values. */
const text = (sections: Section[]) => JSON.stringify(sections.map((section) => section.settings));

describe('a home page nobody has edited', () => {
  it.each([...PRESET_IDS, 'no such preset'])('shows shoppers no prompt, and no gap: %s', (id) => {
    const page = shopperSections(presetSections(id));
    expect(text(page)).not.toMatch(/\[[A-Z]/);
    const types = page.map((section) => section.type);
    expect(types[0]).toBe('hero');
    expect(types).toContain('featured-collection');
    for (const section of page) {
      if (['rich-text', 'image-with-text'].includes(section.type)) {
        expect(section.settings.body || section.settings.image).toBeTruthy();
      }
      if (Array.isArray(section.settings.items)) expect(section.settings.items).not.toHaveLength(0);
    }
    expect(types).not.toContain('testimonials');
  });

  it('leaves the page itself alone, so the preview still shows the prompts', () => {
    const page = defaultSections();
    shopperSections(page);
    expect(page).toEqual(defaultSections());
  });

  it('comes back from storage the same', () => {
    const { sections } = normalizeSections(JSON.parse(JSON.stringify(presetSections('fresh'))));
    expect(shopperSections(sections)).toEqual(shopperSections(presetSections('fresh')));
  });
});

describe('a page the merchant has worked on', () => {
  it('keeps what they wrote, and only that', () => {
    const page = shopperSections([
      createSection('value-props', '1', {
        items: [
          { icon: 'IconTruck', title: 'Out the door by Friday', body: '[How fast do orders leave you?]' },
          { icon: 'IconRotateClockwise', title: '[Returns]', body: '[How long, and on what conditions?]' },
        ],
      }),
      createSection('faq', '1', {
        items: [
          { question: 'Do you repair?', answer: 'Yes.' },
          { question: 'Can I return something?', answer: '[Your returns window and conditions.]' },
        ],
      }),
    ]);
    expect(page[0].settings.items).toEqual([
      { icon: 'IconTruck', title: 'Out the door by Friday', body: '' },
    ]);
    expect(page[1].settings.items).toEqual([{ question: 'Do you repair?', answer: 'Yes.' }]);
  });

  it('keeps a picture whose words are missing', () => {
    const [section] = shopperSections([createSection('image-with-text', '1', { image: '/uploads/a.webp' })]);
    expect(section.settings).toMatchObject({ image: '/uploads/a.webp', body: '' });
  });

  it('leaves their own brackets alone', () => {
    const page = [createSection('rich-text', '1', { heading: '[archive]', body: 'Older work. [Sold]' })];
    expect(shopperSections(page)[0]).toBe(page[0]);
    expect(isUnfilledPrompt('[archive]')).toBe(false);
  });

  it('leaves comparison tables alone: their cells line up by position', () => {
    const page = [createSection('comparison', '1')];
    expect(shopperSections(page)[0]).toBe(page[0]);
  });
});

describe('prompts that shops have saved', () => {
  // As they were before 3.26.0. One that is reworded without being kept would show up in those shops.
  it.each([
    '[Your headline]',
    '[Dispatch speed]',
    '[How fast do orders leave you?]',
    '[Returns]',
    '[How long, and on what conditions?]',
    '[Your guarantee]',
    '[What is covered, and for how long?]',
    '[Your dispatch and delivery times.]',
    '[Your returns window and conditions.]',
    '[Two or three sentences on who you are and why someone should buy from you.]',
    '[Say what makes ordering from you easy — stock accuracy, dispatch speed, whatever is true.]',
    '[How buyers find a part here, and the account terms you actually offer.]',
    '[Payment terms]',
    '[Volume pricing]',
    '[Your stance on discounting]',
    '[Your subscription offer]',
    '[What a subscriber can change, and how easily. Only promise what you will honour.]',
    '[Shipping offer]',
    '[How to cancel]',
    '[How, and how quickly?]',
  ])('are still recognised: %s', (prompt) => {
    expect(isUnfilledPrompt(prompt)).toBe(true);
  });
});

describe('samples we no longer ship', () => {
  const saved = (retired as Saved[]).map(({ type, settings }, index) => createSection(type, String(index), settings));

  it('leaves only copy that is true of any shop', () => {
    const shipping = text([...PRESET_IDS.flatMap(presetSections), ...defaultSections(), ...newSections]);
    const words = (value: unknown): string[] =>
      typeof value === 'string' ? [value] : Object.values(value ?? {}).flatMap(words);
    const left = shopperSections(saved)
      .flatMap((section) => words(section.settings))
      .filter((value) => /^[A-Z].* /.test(value) && !shipping.includes(JSON.stringify(value)));
    expect([...new Set(left)].sort()).toEqual([
      'By room',
      'Search the catalogue',
      'See the edit',
      'Shop by aisle',
      'Shop by concern',
      'The edit',
    ]);
  });

  it('are gone from the preview too, which keeps the prompts', () => {
    const [section] = withoutRetiredSamples([
      createSection('hero', '1', {
        heading: 'Gear that ships before you finish reading this.',
        subheading: '[One line on why someone should buy from you. Say only what you will honour.]',
      }),
    ]);
    expect(section.settings).toMatchObject({ heading: '', subheading: expect.stringMatching(/^\[One line/) });
  });

  it('touch nothing we ship now', () => {
    const now = [
      ...PRESET_IDS.flatMap(presetSections),
      ...defaultSections(),
      ...PAGE_TEMPLATE_IDS.flatMap((id) => pageTemplateSections(id)),
      ...newSections,
    ];
    expect(withoutRetiredSamples(now)).toEqual(now);
    expect(now.flatMap(retiredSamplesIn)).toEqual([]);
  });

  it('are ours only word for word, and a review only by the same name', () => {
    const quote = 'Arrived next morning, exactly as described.';
    const shown = (items: Record<string, unknown>[]) => withoutRetiredSamples([createSection('testimonials', '1', { items })]);
    expect(shown([{ quote, author: 'Dana R.', rating: 3 }])).toEqual([]);
    for (const own of [{ quote, author: 'Dana Reyes' }, { quote: 'Arrived next morning.', author: 'Dana R.' }]) {
      expect(shown([own])[0].settings.items).toEqual([own]);
    }
  });

  it('leave a short heading alone once the merchant has written what is under it', () => {
    const heading = (settings: Record<string, unknown>) =>
      shopperSections([createSection('featured-collection', '1', settings)])[0].settings.heading;
    expect(heading({ heading: 'Best sellers', subheading: 'What people are actually buying this month.' })).toBe('Featured products');
    expect(heading({ heading: 'Best sellers', subheading: 'Counted every Monday.' })).toBe('Best sellers');
    expect(heading({ heading: 'Best sellers', subheading: '' })).toBe('Best sellers');
    expect(heading({ heading: 'Back in stock', collection: '', products: [] })).toBe('Featured products');
    expect(heading({ heading: 'Back in stock', products: ['a'] })).toBe('Back in stock');
    const [newsletter] = shopperSections([createSection('newsletter', '1', { heading: 'Get restock alerts' })]);
    expect(newsletter.settings.heading).toBe('Get restock alerts');
  });

  it('leave a badge alone once half of it is the merchant\'s', () => {
    const own = { icon: 'IconShieldCheck', title: 'Lifetime warranty', body: 'Covered against defects.' };
    const ours = { icon: 'IconShieldCheck', title: 'Two-year warranty', body: 'Covered against defects.' };
    const page = createSection('value-props', '1', { items: [ours, own] });
    expect(withoutRetiredSamples([page])[0].settings.items).toEqual([own]);
    expect(retiredSamplesIn(page)).toEqual(['Two-year warranty']);
    expect(page.settings.items).toEqual([ours, own]);
  });

  it('take the question with the answer, and the section with the last of them', () => {
    const ours = {
      question: 'What if it arrives faulty?',
      answer: 'Tell us within two years and we replace it. You do not pay return postage.',
    };
    const own = { question: 'Do you repair?', answer: 'Yes.' };
    expect(shopperSections([createSection('faq', '1', { items: [ours, own] })])[0].settings.items).toEqual([own]);
    expect(shopperSections([createSection('faq', '1', { items: [ours] })])).toEqual([]);
  });
});

describe('sample hero copy', () => {
  it('gives way to the shop\'s own name, retired or current, for its own preset only', () => {
    expect(isSampleHeroCopy('marquee', 'heading', 'The Autumn Edit')).toBe(true);
    expect(isSampleHeroCopy('marquee', 'heading', '[The name of this collection]')).toBe(true);
    expect(isSampleHeroCopy('studio', 'heading', 'The Autumn Edit')).toBe(false);
    expect(isSampleHeroCopy('marquee', 'heading', 'The Winter Edit')).toBe(false);
  });
});
