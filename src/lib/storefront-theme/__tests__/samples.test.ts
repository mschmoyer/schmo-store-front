/**
 * What shoppers get when a merchant has not finished, and what no one gets.
 */

import { PRESET_IDS, presetSections } from '../presets';
import { isSampleHeroCopy, isSampleReview, isUnfilledPrompt, shopperSections } from '../samples';
import { createSection, defaultSections, normalizeSections } from '../sections';
import type { Section } from '../types';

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

describe('the reviews we made up', () => {
  it('match word for word, by the same name', () => {
    const sample = { quote: 'Arrived next morning, exactly as described.', author: 'Dana R.', rating: 5 };
    expect(isSampleReview(sample)).toBe(true);
    expect(isSampleReview({ ...sample, rating: 3 })).toBe(true);
    expect(isSampleReview({ ...sample, author: 'Dana Reyes' })).toBe(false);
    expect(isSampleReview({ ...sample, quote: 'Arrived next morning.' })).toBe(false);
    expect(isSampleReview({})).toBe(false);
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
