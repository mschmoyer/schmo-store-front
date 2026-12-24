/**
 * Telling our sample copy apart from a merchant's own words.
 *
 * Sign-up saves a preset's page and publishes it, so a shop can go live with nobody having read the copy.
 * Everything here compares whole strings: change one letter and it is the merchant's, and is left alone.
 */

import { PRESETS, presetSectionDefault } from './presets';
import { SECTION_REGISTRY, defaultSections } from './sections';
import type { Section, SectionType } from './types';

/** A string that is one bracketed prompt and nothing else. */
const PROMPT = /^\[[^\]]+\]$/;

/** Every prompt we ship on a home page, built on first use. */
let shippedPrompts: Set<string> | undefined;

/**
 * Whether a string is a prompt of ours that nobody has filled in.
 *
 * Not "anything in brackets": a merchant may well call a section "[archive]".
 *
 * Shops hold saved copies of the prompts, so one that is reworded has to stay recognised here.
 *
 * @param value - A setting's value
 * @returns True when it is still exactly as shipped
 */
export function isUnfilledPrompt(value: unknown): boolean {
  if (typeof value !== 'string' || !PROMPT.test(value.trim())) return false;
  if (!shippedPrompts) {
    const found = new Set<string>();
    const collect = (node: unknown): void => {
      if (typeof node === 'string') {
        if (PROMPT.test(node)) found.add(node);
      } else if (node && typeof node === 'object') Object.values(node).forEach(collect);
    };
    collect(Object.values(SECTION_REGISTRY).map((definition) => definition.defaultSettings));
    collect(Object.values(PRESETS).map((preset) => preset.sections));
    collect(defaultSections());
    shippedPrompts = found;
  }
  return shippedPrompts.has(value.trim());
}

/** The one field an item is nothing without. A question with no answer is worse than no question. */
const ITEM_NEEDS: Partial<Record<SectionType, string>> = { faq: 'answer', testimonials: 'quote' };

/** Sections that are a heading over nothing once their body is gone. */
const NEEDS_BODY: readonly SectionType[] = ['rich-text', 'image-with-text'];

/**
 * One section without its unfilled prompts.
 * @param section - The section
 * @returns The same object when it holds none, a trimmed copy, or null when nothing worth showing is left
 */
function withoutPrompts(section: Section): Section | null {
  // Its cells line up by position, so taking one out would move the rest.
  if (section.type === 'comparison') return section;

  const settings: Record<string, unknown> = { ...section.settings };
  let changed = false;

  for (const field of SECTION_REGISTRY[section.type].settingsSchema) {
    const value = settings[field.id];
    if (isUnfilledPrompt(value)) {
      settings[field.id] = '';
      changed = true;
      continue;
    }
    if (field.type !== 'list' || !Array.isArray(value)) continue;

    const needs = ITEM_NEEDS[section.type];
    const words = (field.itemFields ?? []).filter((item) => item.type !== 'icon');
    let trimmed = false;
    const items = (value as Record<string, unknown>[]).flatMap((item) => {
      const unfilled = Object.keys(item).filter((key) => isUnfilledPrompt(item[key]));
      if (unfilled.length === 0) return [item];
      trimmed = true;
      const kept = { ...item, ...Object.fromEntries(unfilled.map((key) => [key, ''])) } as typeof item;
      const worthShowing = needs
        ? Boolean(kept[needs])
        : words.some(({ id }) => typeof kept[id] === 'string' && kept[id] !== '');
      return worthShowing ? [kept] : [];
    });
    if (!trimmed) continue;
    if (items.length === 0) return null;
    settings[field.id] = items;
    changed = true;
  }

  if (!changed) return section;
  if (NEEDS_BODY.includes(section.type) && !settings.body && !settings.image) return null;
  return { ...section, settings };
}

/**
 * A home page as shoppers get it: no unfilled prompts, and no gaps where they were.
 *
 * The preview keeps them, because there they are instructions to the merchant. Custom pages keep them too:
 * a returns page with its answers quietly missing would be worse than one that is plainly unfinished.
 *
 * @param sections - The page's sections, normalized
 * @returns The sections to render
 */
export function shopperSections(sections: Section[]): Section[] {
  return sections.flatMap((section) => withoutPrompts(section) ?? []);
}

/**
 * Reviews we made up and shipped as samples until 3.26.0.
 *
 * Shops have them saved, some without ever having seen them. Nobody said these things, so nothing renders
 * them, and the editor says why.
 */
const SAMPLE_REVIEWS: readonly (readonly [quote: string, author: string])[] = [
  ['Arrived next morning, exactly as described.', 'Dana R.'],
  ['The only shop I trust for hard-to-find parts.', 'Marcus T.'],
  ['Straight answers on stock. Rare these days.', 'Priya K.'],
  ['Six weeks in and my skin has stopped arguing with me.', 'Nadia S.'],
  ['The only serum that did not make me break out.', 'Joelle P.'],
  ['I can pronounce everything on the label. That sold me.', 'Ren M.'],
  ['Cancelled twice, came back twice. That is my review.', 'Tom A.'],
  ['Turns up on the day it says it will, every time.', 'Bea C.'],
  ['Skipping a week takes one tap. That is rarer than it should be.', 'Iva L.'],
];

/**
 * Whether a testimonial is one of the samples we made up, word for word and by the same name.
 * @param item - An entry of a testimonials section
 * @returns True when it must not be shown
 */
export function isSampleReview(item: Record<string, unknown>): boolean {
  const same = (value: unknown, sample: string) => typeof value === 'string' && value.trim() === sample;
  return SAMPLE_REVIEWS.some(([quote, author]) => same(item.quote, quote) && same(item.author, author));
}

/** Hero copy the first six presets used to open with. Shops have it saved. */
const RETIRED_HERO_COPY: Record<string, { heading: string; subheading: string }> = {
  studio: {
    heading: 'Made slowly, in a workshop you could visit.',
    subheading:
      'Every piece is finished by hand, so no two are identical. What is on the shelf is what we have.',
  },
  voltage: { heading: 'Gear that ships before you finish reading this.', subheading: '' },
  bloom: {
    heading: 'Short ingredient lists. Nothing you have to look up.',
    subheading:
      'Formulated with the fewest things that work, and the full list printed on the front of the bottle.',
  },
  depot: { heading: 'Parts, in stock, with the numbers on them.', subheading: '' },
  marquee: {
    heading: 'The Autumn Edit',
    subheading: 'Eighteen pieces. Cut once, in a mill we have used for nine years.',
  },
  fresh: { heading: 'Order it once. It turns up on schedule.', subheading: '' },
};

/**
 * Whether a hero still says what its preset shipped with, now or before 3.26.0.
 *
 * The hero shows the shop's own name and description instead of a sample. Without the retired copy, changing
 * the samples would have put the old ones on every shop that had saved them.
 *
 * @param presetId - The shop's preset
 * @param key - Which setting
 * @param value - Its value, trimmed
 * @returns True when the merchant has not written it
 */
export function isSampleHeroCopy(
  presetId: string,
  key: 'heading' | 'subheading',
  value: string,
): boolean {
  const retired = Object.prototype.hasOwnProperty.call(RETIRED_HERO_COPY, presetId)
    ? RETIRED_HERO_COPY[presetId][key]
    : '';
  return value === retired || value === presetSectionDefault(presetId, 'hero', key).trim();
}
