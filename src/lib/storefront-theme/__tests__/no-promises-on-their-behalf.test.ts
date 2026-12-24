/**
 * Shipped copy may not say anything about a shop we know nothing about.
 *
 * Sign-up saves a preset's page and publishes it, so this copy goes live as the
 * merchant's own word, often before they have read it. A merchant picked
 * "Marquee" and published; their live shop, selling Lightroom presets, then read
 * "One mill, nine years" and, under a heading of its own, "We do not run sales".
 * Others promised a two-year warranty with free return postage, or showed five
 * stars from three customers who do not exist.
 *
 * This file used to allow the first kind as "brand voice". It is a false statement
 * of fact in somebody's shop, so now:
 *
 *   - **Headings and buttons** have to be true of any shop: "Shop by category".
 *   - **Everything longer is a bracketed prompt**, or blank. So is a headline, a
 *     review and the name under it.
 *
 * Shoppers never see a prompt on a home page (`samples.ts`), so a page nobody has
 * edited is short rather than false.
 */

import { PAGE_TEMPLATE_IDS, pageTemplateSections } from '../page-templates';
import { PRESETS, PRESET_IDS, presetSections } from '../presets';
import { shopperSections } from '../samples';
import { SECTION_REGISTRY, createSection, defaultSections } from '../sections';
import { SECTION_TYPES, type Section } from '../types';
import retired from './fixtures/retired-samples.json';

/**
 * Patterns that state something a customer could hold a merchant to.
 *
 * Kept to claims with a *number or a named term* in them. A vaguer promise
 * ("fast delivery") is puffery a merchant will rewrite and nobody can enforce;
 * "30-day returns" is a term of sale.
 */
const COMMITMENTS: { label: string; pattern: RegExp }[] = [
  { label: 'a delivery or dispatch time', pattern: /\b(same[- ]day|next[- ]day|overnight|within \d+ (hours|days)|before \d+\s*(am|pm))\b/i },
  // A duration only matters when it is attached to something a customer could
  // claim under. "Two-year warranty" is a term of sale; "a mill we have used
  // for nine years" is history, and flagging it would push merchants towards
  // bracketed placeholders where real brand copy belongs. So the duration and
  // the commitment noun have to appear together, in either order.
  {
    label: 'a returns or warranty window',
    pattern:
      /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)[- ](day|week|month|year)s?\b[^.!?]{0,40}?\b(warrant|guarantee|return|refund|exchange|trial)/i,
  },
  {
    label: 'a returns or warranty window',
    pattern:
      /\b(warrant|guarantee|return|refund|exchange|trial)\w*\b[^.!?]{0,40}?\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)[- ](day|week|month|year)s?\b/i,
  },
  { label: 'a free-shipping or free-returns offer', pattern: /\bfree (shipping|returns|delivery|samples|postage)\b/i },
  { label: 'payment terms', pattern: /\bnet[- ]?\d+\b/i },
  { label: 'a discount rate', pattern: /\b(save|off)\s*\d+\s*%|\b\d+\s*%\s*(off|discount)\b/i },
  { label: 'a stated pricing policy', pattern: /\bwe (do not|don't|never) (run sales|discount)\b/i },
  { label: 'a no-restocking-fee promise', pattern: /\bno restocking fee\b/i },
  { label: 'a price threshold', pattern: /\bfree over \$?\d+/i },
];

/**
 * Facts a heading or a button can state in passing.
 *
 * Not a list of the old phrases: each pattern is a kind of claim, and the last
 * test in this file checks that it catches every one we shipped.
 */
const FACTS: { label: string; pattern: RegExp }[] = [
  {
    label: 'that something is popular',
    pattern: /\b(best[- ]?sell\w*|favou?rites?|most (popular|loved|bought|often)|loved|fast movers|reordered|repurchased|coming back)\b/i,
  },
  { label: 'that something is new or in stock', pattern: /\b(just landed|in stock|new this|restock\w*|warehouse|still warm)\b/i },
  { label: 'how things are made', pattern: /\b(by hand|handmade|small batch|workshop|bench|kiln|mill)\b/i },
  { label: 'a kind of business', pattern: /\b(trade counter|subscri(ption|bers?)|skin(care)?)\b/i },
  { label: 'a number', pattern: /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eighteen)\s+\w/i },
  // "Brands we carry" heads a row of logos the merchant uploaded, so it is true whenever it shows.
  { label: 'something the shop does or did', pattern: /\bwe (?!carry\b)|\b(people|who) (pack|actually)\b/i },
  { label: 'what every order gets', pattern: /\b(ships?|every (line|piece|order|time)|on schedule|skip any)\b/i },
];

/** Settings that are sentences about the shop, whichever section they are in. */
const PROMPT_ONLY = ['body', 'subheading', 'answer', 'quote', 'author', 'tagline', 'eyebrow', 'badge'];

/**
 * Strip bracketed prompts, which are allowed to mention anything precisely
 * because they are visibly unfinished.
 *
 * @param value - Copy to examine
 * @returns The copy outside any `[...]` prompt
 */
function outsidePrompts(value: string): string {
  return value.replace(/\[[^\]]*\]/g, ' ');
}

/**
 * Every string in a section's settings, flattened.
 *
 * Settings are free-form JSON — `items` on a value-props or FAQ section is an
 * array of objects — so this walks the whole tree rather than reading known
 * keys, which would miss exactly the nested copy that carried the worst of it.
 *
 * @param value - A settings value
 * @returns Every string found
 */
function strings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === 'object') return Object.values(value).flatMap(strings);
  return [];
}

/**
 * Check one composition.
 * @param label - What is being checked, for the failure message
 * @param sections - The composition
 * @returns One human-readable finding per offending string
 */
function findings(label: string, sections: Section[]): string[] {
  const out: string[] = [];
  for (const section of sections) {
    for (const value of strings(section.settings)) {
      const copy = outsidePrompts(value);
      for (const { label: kind, pattern } of COMMITMENTS) {
        if (pattern.test(copy)) {
          out.push(`${label} → ${section.type}: states ${kind} — ${JSON.stringify(value)}`);
        }
      }
    }
  }
  return out;
}

/**
 * Copy that has to be a prompt and is not, or that states a fact.
 *
 * Page templates are not held to this: they are created one at a time by a merchant who then edits
 * them, and their headings name the page.
 *
 * @param label - What is being checked
 * @param sections - The composition
 * @returns One finding per offending string
 */
function claims(label: string, sections: Section[]): string[] {
  const out: string[] = [];
  const walk = (type: string, key: string, value: unknown): void => {
    if (Array.isArray(value)) return value.forEach((entry) => walk(type, key, entry));
    if (value && typeof value === 'object') {
      return Object.entries(value).forEach(([id, entry]) => walk(type, id, entry));
    }
    if (typeof value !== 'string') return;
    const copy = outsidePrompts(value).trim();
    if (!copy) return;
    const where = `${label} → ${type}.${key}`;
    if (PROMPT_ONLY.includes(key) || (type === 'hero' && key === 'heading')) {
      out.push(`${where}: has to be a [prompt] — ${JSON.stringify(value)}`);
      return;
    }
    // A question claims nothing. Its answer is checked above.
    if (copy.endsWith('?')) return;
    for (const { label: kind, pattern } of FACTS) {
      if (/^(heading|title|label|name|caption|.*Label)$/.test(key) && pattern.test(copy)) {
        out.push(`${where}: states ${kind} — ${JSON.stringify(value)}`);
      }
    }
  };
  for (const section of sections) walk(section.type, 'settings', section.settings);
  return out;
}

describe('shipped copy states nothing about the shop', () => {
  it('holds for every preset, whose page sign-up saves and publishes', () => {
    expect(PRESET_IDS.flatMap((id) => claims(`preset "${id}"`, presetSections(id)))).toEqual([]);
  });

  it('holds for the starter page', () => {
    expect(claims('default sections', defaultSections())).toEqual([]);
  });

  it('holds for what a new section is filled in with', () => {
    const sections = SECTION_TYPES.map((type) => ({
      id: type,
      type,
      enabled: true,
      settings: SECTION_REGISTRY[type].defaultSettings,
    }));
    expect(claims('new section', sections)).toEqual([]);
    expect(findings('new section', sections)).toEqual([]);
  });

  it('holds for shops that saved the old samples, once the retired ones are taken out', () => {
    const saved = (retired as { type: Section['type']; settings: Record<string, unknown> }[]).map(
      ({ type, settings }, index) => createSection(type, String(index), settings),
    );
    expect(claims('saved', saved).length).toBeGreaterThan(50);
    expect(claims('shown', shopperSections(saved))).toEqual([]);
    expect(findings('shown', shopperSections(saved))).toEqual([]);
  });

  it('gives no stars nobody gave', () => {
    const pages = [...PRESET_IDS.map((id) => presetSections(id)), defaultSections()].flat();
    const ratings = pages
      .filter((section) => section.type === 'testimonials')
      .flatMap((section) => (section.settings.items as { rating: number }[]).map((item) => item.rating));
    expect(ratings.length).toBeGreaterThan(0);
    expect(ratings.filter((rating) => rating !== 0)).toEqual([]);
  });
});

describe('shipped copy makes no promises on a merchant behalf', () => {
  it('holds for every preset composition', () => {
    const all = PRESET_IDS.flatMap((id) => findings(`preset "${id}"`, presetSections(id)));
    expect(all).toEqual([]);
  });

  it('holds for the starter composition a store gets with no preset', () => {
    expect(findings('default sections', defaultSections())).toEqual([]);
  });

  it('holds for every page template', () => {
    const all = PAGE_TEMPLATE_IDS.flatMap((id) =>
      findings(`page template "${id}"`, pageTemplateSections(id)),
    );
    expect(all).toEqual([]);
  });

  it('still ships no preset with the announcement bar enabled or filled in', () => {
    // The original instance of this rule, from `presets.ts`. A promise in the
    // header is worse than one in a section: it is on every page, and it used
    // to be published by an onboarding step that had no preview.
    for (const id of PRESET_IDS) {
      const announcement = PRESETS[id].theme.header.announcement;
      expect(`${id}: enabled=${announcement?.enabled}`).toBe(`${id}: enabled=false`);
      expect(`${id}: text=${JSON.stringify(announcement?.text ?? '')}`).toBe(`${id}: text=""`);
    }
  });
});

describe('the rule itself', () => {
  it('catches the copy that shipped before this test existed', () => {
    // Guards against the patterns being loosened into uselessness later.
    const offenders = [
      'Everything in stock ships the same day. Free returns for 30 days.',
      '30-day returns',
      'Two-year warranty',
      'Net-30 available',
      'We do not run sales',
      'Subscribe and save 15%',
      'Free over $75',
      'No restocking fee, ever.',
      'Order before 3pm on weekdays.',
    ];
    for (const copy of offenders) {
      const hit = COMMITMENTS.some(({ pattern }) => pattern.test(outsidePrompts(copy)));
      expect(`${copy} → ${hit ? 'caught' : 'MISSED'}`).toBe(`${copy} → caught`);
    }
  });

  it('leaves headings that are true of any shop alone', () => {
    // If this starts failing, the patterns have grown too greedy.
    const allowed = ['Shop by category', 'About us', 'Questions', 'Featured products', 'Keep me posted'];
    const patterns = [...COMMITMENTS, ...FACTS];
    expect(allowed.filter((copy) => patterns.some(({ pattern }) => pattern.test(copy)))).toEqual([]);
  });

  it('catches every fact we used to ship', () => {
    const shipped = (type: Section['type'], settings: Record<string, unknown>): Section => ({
      id: type,
      type,
      enabled: true,
      settings,
    });
    const old = [
      shipped('hero', { heading: 'Gear that ships before you finish reading this.' }),
      shipped('hero', { heading: 'The Autumn Edit' }),
      shipped('hero', { eyebrow: 'Small batch' }),
      shipped('hero', { primaryLabel: 'Start a subscription' }),
      shipped('hero', { primaryLabel: 'Shop skincare' }),
      shipped('rich-text', { heading: 'A note from the bench' }),
      shipped('rich-text', { body: 'One kiln, two benches, and a rule.' }),
      shipped('image-with-text', { heading: 'One mill, nine years' }),
      shipped('image-with-text', { heading: 'Why people keep coming back' }),
      shipped('image-with-text', { heading: 'Run by people who pack the boxes' }),
      shipped('featured-collection', { heading: 'Best sellers' }),
      shipped('featured-collection', { heading: 'Customer favourites' }),
      shipped('featured-collection', { heading: 'Loved right now' }),
      shipped('featured-collection', { heading: 'Fast movers' }),
      shipped('featured-collection', { heading: 'Just landed' }),
      shipped('featured-collection', { heading: 'Back in stock' }),
      shipped('featured-collection', { heading: 'New this season' }),
      shipped('value-props', { items: [{ title: 'Skip any delivery', body: '' }] }),
      shipped('value-props', { items: [{ title: 'Specifications', body: 'Weights on every line.' }] }),
      shipped('faq', { items: [{ question: 'Faulty?', answer: 'We replace it within two years.' }] }),
      shipped('testimonials', { items: [{ quote: 'The only shop I trust.', author: '' }] }),
      shipped('testimonials', { items: [{ quote: '', author: 'Dana R.' }] }),
      shipped('testimonials', { heading: 'What subscribers say' }),
      shipped('newsletter', { heading: 'Get restock alerts' }),
      shipped('newsletter', { body: 'One email a week.' }),
    ];
    expect(old.filter((section) => claims('old', [section]).length === 0)).toEqual([]);
  });

  it('treats a bracketed prompt as unfinished, whatever it says', () => {
    expect(
      COMMITMENTS.some(({ pattern }) =>
        pattern.test(outsidePrompts('[How many days do customers have to return an item?]')),
      ),
    ).toBe(false);
  });
});
