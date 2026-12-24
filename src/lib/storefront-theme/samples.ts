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

/**
 * What we shipped as samples until 3.27.0, less the copy that was true of any shop.
 *
 * Shops have it saved, some without ever having read it, and it makes claims: a two-year warranty, stock
 * counts read from the warehouse, a kiln. So no shop shows it, and the editor says why.
 *
 * - `lines` are whole sentences. Nobody writes the same one by chance, so a match is ours.
 * - `labels` are short enough that a merchant may have chosen the words. "Best sellers" is ours only while a
 *   line of ours is still beside it. Each maps to what shows instead, blank where nothing is missed.
 * - `beside` is a prompt that shipped next to a label, where there was no line.
 * - `pairs` are a list item's title and body, and have to match together.
 */
interface RetiredCopy {
  lines?: readonly string[];
  labels?: Record<string, Record<string, string>>;
  beside?: string;
  pairs?: readonly (readonly [string, string])[];
}

const RETIRED: Partial<Record<SectionType, RetiredCopy>> = {
  hero: {
    lines: [
      'Made slowly, in a workshop you could visit.',
      'Every piece is finished by hand, so no two are identical. What is on the shelf is what we have.',
      'Gear that ships before you finish reading this.',
      'Live warehouse counts. Order before 3pm on a weekday and it leaves the building the same day.',
      'Short ingredient lists. Nothing you have to look up.',
      'Formulated with the fewest things that work, and the full list printed on the front of the bottle.',
      'Parts, in stock, with the numbers on them.',
      'Search by part number or work down the categories. Live counts, net-30 terms, no minimum order.',
      'Eighteen pieces. Cut once, in a mill we have used for nine years.',
      'Order it once. It turns up on schedule.',
      'Skip, pause or cancel from the first email. No lock-in, and no phone call to get out of it.',
      'Subscribe and save 15%',
      'Everything in stock. Shipped today.',
      'Live inventory straight from our warehouse, so what you see is genuinely on the shelf.',
      'Built to last. Priced to move.',
      'Everything in stock ships the same day. Free returns for 30 days.',
    ],
    labels: {
      eyebrow: { 'Small batch': '', 'In stock now': '', 'Skin first': '', 'Trade counter': '', 'New arrivals': '' },
      heading: { 'The Autumn Edit': '' },
      primaryLabel: { 'Shop skincare': 'Shop all', 'Start a subscription': 'Shop all' },
      secondaryLabel: { 'How it works': '' },
    },
  },
  'featured-collection': {
    lines: [
      'Fresh off the bench, in the quantities we could actually make.',
      'The newest stock, still warm from receiving.',
      'What is repurchased most often, this month.',
      'The lines that leave the shelf most often.',
      'Reordered more than anything else on the site.',
      'What people are actually buying this month.',
    ],
    labels: {
      heading: {
        'New this season': 'Featured products',
        'Just landed': 'Featured products',
        'Loved right now': 'Featured products',
        'Fast movers': 'Featured products',
        'Customer favourites': 'Featured products',
        'Best sellers': 'Featured products',
        'Back in stock': 'Featured products',
      },
    },
  },
  'image-with-text': {
    lines: [
      'Hand work is slow work. A mug takes four days from wheel to wrapping, most of which is drying and firing. We would rather charge honestly for that than thin the clay.',
      'Three steps, twice a day, four minutes. We would rather you finish a small routine than abandon a big one.',
      'We buy the whole run rather than a sample, which is why a colour disappears and does not come back.',
      'We built this shop on top of our own warehouse. Stock counts are real, shipping estimates are real, and the person answering your email has held the product.',
      'Real stock counts, honest shipping estimates and a human on the other end of the email.',
    ],
    labels: {
      heading: {
        'Why our things cost what they cost': '',
        'A routine you will actually keep': '',
        'One mill, nine years': '',
        'Run by people who pack the boxes': '',
        'Why people keep coming back': '',
      },
      ctaLabel: { 'Build your routine': 'Shop all', 'Read the notes': 'Shop all' },
    },
    beside: '[Two or three sentences on who you are and why someone should buy from you.]',
  },
  'rich-text': {
    lines: [
      'We keep the workshop small on purpose. One kiln, two benches, and a rule that nothing leaves until it would be good enough for our own table.',
      'Marking a price down two months after someone paid it is a way of telling them they were wrong to trust you. We price it once.',
      'We started in a garage with one pallet of stock and a label printer. Ten years later we still pack every order ourselves.',
    ],
    labels: { heading: { 'A note from the bench': '', 'We do not run sales': '' } },
  },
  faq: {
    lines: [
      'Yes. It is read straight from the warehouse, not from a nightly export.',
      'Tell us within two years and we replace it. You do not pay return postage.',
      'Yes. An account only adds order history and net-30 terms.',
      'Anything over 30kg goes on a pallet and is quoted at checkout from the delivery address.',
      'It is read from the warehouse on every page load.',
      'Any time, in two taps, with no phone call.',
      'Skip as many weeks as you like. Skipped weeks are never charged.',
      'Same day on weekdays for orders placed before 3pm.',
      'Within 30 days, unused, in its original packaging.',
    ],
  },
  newsletter: {
    lines: [
      'One email per firing, with what came out of it. Nothing else.',
      'One message when something lands or comes back in stock.',
      'We will nudge you roughly when your bottle should be running out.',
      'One email a week: what is new, and what came back in stock.',
      'One email when something you want is back in stock. Nothing else.',
    ],
    labels: {
      heading: {
        'Know when the kiln opens': 'Stay in touch',
        'Get the drop first': 'Stay in touch',
        'Restock reminders': 'Stay in touch',
        'News and restocks': 'Stay in touch',
        'Get restock alerts': 'Stay in touch',
      },
      buttonLabel: { 'Remind me': 'Subscribe' },
    },
  },
  'value-props': {
    pairs: [
      ['Same-day dispatch', 'Weekdays, before 3pm.'],
      ['Same-day dispatch', 'Order before 3pm on weekdays.'],
      ['Two-year warranty', 'Covered against defects.'],
      ['30-day returns', 'No restocking fee.'],
      ['30-day returns', 'No restocking fee, ever.'],
      ['Dispatched same day', 'On stocked lines ordered before 4pm.'],
      ['Net-30 available', 'On approved trade accounts.'],
      ['Volume pricing', 'Breaks at 10, 50 and 250 units.'],
      ['Full specifications', 'Dimensions and weights on every line.'],
      ['Skip any delivery', 'From the app or the email.'],
      ['Free over $75', 'On every repeat order.'],
      ['Cancel in two taps', 'No phone call, no retention offer.'],
    ],
  },
  // Quote and author: nobody said these things.
  testimonials: {
    pairs: [
      ['Arrived next morning, exactly as described.', 'Dana R.'],
      ['The only shop I trust for hard-to-find parts.', 'Marcus T.'],
      ['Straight answers on stock. Rare these days.', 'Priya K.'],
      ['Six weeks in and my skin has stopped arguing with me.', 'Nadia S.'],
      ['The only serum that did not make me break out.', 'Joelle P.'],
      ['I can pronounce everything on the label. That sold me.', 'Ren M.'],
      ['Cancelled twice, came back twice. That is my review.', 'Tom A.'],
      ['Turns up on the day it says it will, every time.', 'Bea C.'],
      ['Skipping a week takes one tap. That is rarer than it should be.', 'Iva L.'],
    ],
  },
};

/** The two fields a pair is made of. */
const PAIR_KEYS: Partial<Record<SectionType, readonly [string, string]>> = {
  'value-props': ['title', 'body'],
  testimonials: ['quote', 'author'],
};

/** The one field an item is nothing without. A question with no answer is worse than no question. */
const ITEM_NEEDS: Partial<Record<SectionType, string>> = { faq: 'answer', testimonials: 'quote' };

/** Sections that are a heading over nothing once their body is gone. */
const NEEDS_BODY: readonly SectionType[] = ['rich-text', 'image-with-text'];

const trimmed = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** One section after our own words are taken out of it. */
interface Cleaned {
  /** The same object when nothing was taken out, a copy, or null when nothing worth showing is left. */
  section: Section | null;
  /** Each retired sample that was taken out, for the editor to name. */
  retired: string[];
}

/**
 * Take our own words out of one section.
 * @param section - The section
 * @param prompts - Whether unfilled prompts go too, or only retired samples
 * @returns What is left, and which samples went
 */
function clean(section: Section, prompts: boolean): Cleaned {
  const retired: string[] = [];
  // Its cells line up by position, so taking one out would move the rest.
  if (section.type === 'comparison') return { section, retired };

  const { lines = [], labels = {}, beside, pairs = [] } = RETIRED[section.type] ?? {};
  const pairKeys = PAIR_KEYS[section.type];
  const settings: Record<string, unknown> = { ...section.settings };
  let changed = false;

  /** Whether a value goes, noting it when it is a retired sample. */
  const goes = (value: unknown): boolean => {
    if (lines.includes(trimmed(value))) {
      retired.push(trimmed(value));
      return true;
    }
    return prompts && isUnfilledPrompt(value);
  };

  // "Back in stock" shipped with no line under it. It is false over products nobody picked.
  const unpicked =
    section.type === 'featured-collection' &&
    trimmed(settings.heading) === 'Back in stock' &&
    !trimmed(settings.subheading) &&
    !settings.collection &&
    !(Array.isArray(settings.products) && settings.products.length > 0);
  const unread =
    unpicked ||
    Object.values(settings).some((value) => lines.includes(trimmed(value)) || (beside && trimmed(value) === beside));

  for (const field of SECTION_REGISTRY[section.type].settingsSchema) {
    const value = settings[field.id];
    const label = trimmed(value);
    if (goes(value)) {
      settings[field.id] = '';
      changed = true;
      continue;
    }
    if (unread && Object.prototype.hasOwnProperty.call(labels[field.id] ?? {}, label)) {
      settings[field.id] = labels[field.id][label];
      retired.push(label);
      changed = true;
      continue;
    }
    if (field.type !== 'list' || !Array.isArray(value)) continue;

    const needs = ITEM_NEEDS[section.type];
    const words = (field.itemFields ?? []).filter((item) => item.type !== 'icon');
    let touched = false;
    const items = (value as Record<string, unknown>[]).flatMap((item) => {
      if (pairKeys) {
        const [first, second] = pairKeys.map((key) => trimmed(item[key]));
        if (pairs.some((pair) => pair[0] === first && pair[1] === second)) {
          retired.push(first);
          touched = true;
          return [];
        }
      }
      const going = Object.keys(item).filter((key) => goes(item[key]));
      if (going.length === 0) return [item];
      touched = true;
      const kept = { ...item, ...Object.fromEntries(going.map((key) => [key, ''])) } as typeof item;
      const worthShowing = needs
        ? Boolean(kept[needs])
        : words.some(({ id }) => typeof kept[id] === 'string' && kept[id] !== '');
      return worthShowing ? [kept] : [];
    });
    if (!touched) continue;
    if (items.length === 0) return { section: null, retired };
    settings[field.id] = items;
    changed = true;
  }

  if (!changed) return { section, retired };
  if (NEEDS_BODY.includes(section.type) && !settings.body && !settings.image) {
    return { section: null, retired };
  }
  return { section: { ...section, settings }, retired };
}

/**
 * A page without the samples we no longer ship. For everyone, the merchant's preview included.
 *
 * What is saved is not changed, and one edited letter makes a sample the merchant's own.
 *
 * @param sections - The page's sections, normalized
 * @returns The sections to render
 */
export function withoutRetiredSamples(sections: Section[]): Section[] {
  return sections.flatMap((section) => clean(section, false).section ?? []);
}

/**
 * A home page as shoppers get it: no retired samples, no unfilled prompts, and no gaps where they were.
 *
 * The preview keeps the prompts, because there they are instructions to the merchant. Custom pages keep them
 * too: a returns page with its answers quietly missing would be worse than one that is plainly unfinished.
 *
 * @param sections - The page's sections, normalized
 * @returns The sections to render
 */
export function shopperSections(sections: Section[]): Section[] {
  return sections.flatMap((section) => clean(section, true).section ?? []);
}

/**
 * The retired samples a section still has saved, so the editor can say which words are not shown.
 * @param section - The section
 * @returns Each one, as saved
 */
export function retiredSamplesIn(section: Section): string[] {
  return clean(section, false).retired;
}

/**
 * Whether a hero still says what its preset shipped with, now or before 3.27.0.
 *
 * The hero shows the shop's own name and description instead of a sample.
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
  if (value === presetSectionDefault(presetId, 'hero', key).trim()) return true;
  if (RETIRED.hero?.lines?.includes(value)) return true;
  // Its headline always gave way to the shop's name on its own preset. Elsewhere it may be a real autumn edit.
  return presetId === 'marquee' && key === 'heading' && value === 'The Autumn Edit';
}
