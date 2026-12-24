/**
 * A human-readable diff between two customizer documents.
 *
 * Used by the publish confirmation: "publish" is irreversible from the
 * merchant's point of view, so they get told in plain words what is about to
 * change on their live shop rather than a version number.
 *
 * Labels come from the engine's own registries wherever one exists (section
 * labels, font labels, preset names), so a new section type or font shows up
 * here correctly with no change to this file.
 */

import {
  FONTS,
  PRESETS,
  getSectionDefinition,
  isFieldVisible,
  resolveTheme,
  type Section,
  type SettingField,
  type StorefrontThemeInput,
} from '@/lib/storefront-theme';

import { THEME_GROUPS } from '../rail/themeSchema';
import { getIn } from './reducer';
import type { CustomizerDoc } from './types';

export interface DiffEntry {
  /** Grouping shown as a small heading in the dialog. */
  group: 'Theme' | 'Sections' | 'Custom CSS';
  /** One line of plain English. */
  label: string;
  /** Optional before/after, rendered as two swatches or two chips. */
  from?: string;
  to?: string;
  /** Set when `from`/`to` are hex colors so the dialog can draw swatches. */
  kind?: 'color' | 'text';
}

/** Settings whose value is an address nobody would recognise. */
const IMAGE_PATHS = new Set([
  'identity.logo',
  'identity.icon',
  'identity.appIcon',
  'pageBackground.image',
  'pageBackground.phoneImage',
]);

/** Theme paths worth naming, in the order a merchant thinks about them. */
export const THEME_FIELDS: ReadonlyArray<{ path: string; label: string; kind?: 'color' }> = [
  { path: 'preset', label: 'Preset' },
  { path: 'identity.logo', label: 'Logo' },
  { path: 'identity.logoSize', label: 'Logo size' },
  { path: 'identity.showName', label: 'Name beside the logo' },
  { path: 'identity.title', label: 'Browser tab title' },
  { path: 'identity.icon', label: 'Tab icon' },
  { path: 'identity.appIcon', label: 'App icon' },
  { path: 'brand.color', label: 'Brand colour', kind: 'color' },
  { path: 'brand.colorOnBrand', label: 'Text on brand', kind: 'color' },
  { path: 'brand.surface', label: 'Page background', kind: 'color' },
  { path: 'brand.surfaceRaised', label: 'Card background', kind: 'color' },
  { path: 'brand.text', label: 'Text colour', kind: 'color' },
  { path: 'brand.textMuted', label: 'Muted text colour', kind: 'color' },
  { path: 'brand.border', label: 'Border colour', kind: 'color' },
  { path: 'brand.success', label: 'Success colour', kind: 'color' },
  { path: 'brand.warning', label: 'Warning colour', kind: 'color' },
  { path: 'brand.danger', label: 'Error colour', kind: 'color' },
  { path: 'brand.scheme', label: 'Colour scheme' },
  { path: 'pageBackground.image', label: 'Background image' },
  { path: 'pageBackground.fit', label: 'Background image fit' },
  { path: 'pageBackground.focus', label: 'Background image focus' },
  { path: 'pageBackground.tileSize', label: 'Background pattern size' },
  { path: 'pageBackground.veil', label: 'Background image fade' },
  { path: 'pageBackground.phoneImage', label: 'Background image on phones' },
  { path: 'surfaces.card.text', label: 'Card text', kind: 'color' },
  { path: 'surfaces.card.accent', label: 'Card buttons and links', kind: 'color' },
  { path: 'surfaces.card.note', label: 'Card taglines', kind: 'color' },
  { path: 'surfaces.one.background', label: 'Surface one background', kind: 'color' },
  { path: 'surfaces.one.text', label: 'Surface one text', kind: 'color' },
  { path: 'surfaces.one.accent', label: 'Surface one buttons and links', kind: 'color' },
  { path: 'surfaces.one.note', label: 'Surface one taglines', kind: 'color' },
  { path: 'surfaces.two.background', label: 'Surface two background', kind: 'color' },
  { path: 'surfaces.two.text', label: 'Surface two text', kind: 'color' },
  { path: 'surfaces.two.accent', label: 'Surface two buttons and links', kind: 'color' },
  { path: 'surfaces.two.note', label: 'Surface two taglines', kind: 'color' },
  { path: 'typography.headingFont', label: 'Heading font' },
  { path: 'typography.bodyFont', label: 'Body font' },
  { path: 'typography.labelFont', label: 'Label font' },
  { path: 'typography.accentFont', label: 'Accent font' },
  { path: 'typography.labelCase', label: 'Menu link case' },
  { path: 'typography.scale', label: 'Type scale' },
  { path: 'typography.headingWeight', label: 'Heading weight' },
  { path: 'typography.headingCase', label: 'Heading case' },
  { path: 'typography.headingTracking', label: 'Heading tracking' },
  { path: 'shape.radius', label: 'Corner radius' },
  { path: 'shape.borderWidth', label: 'Border width' },
  { path: 'shape.shadow', label: 'Shadow' },
  { path: 'shape.density', label: 'Density' },
  { path: 'shape.rules', label: 'Dividing lines' },
  { path: 'buttons.style', label: 'Button style' },
  { path: 'buttons.uppercase', label: 'Uppercase buttons' },
  { path: 'cards.style', label: 'Card style' },
  { path: 'cards.surface', label: 'Card colour' },
  { path: 'cards.decoration', label: 'Card decoration' },
  { path: 'cards.tilt', label: 'Card angle' },
  { path: 'productCard.imageRatio', label: 'Product image shape' },
  { path: 'productCard.imageFit', label: 'Product image fit' },
  { path: 'productCard.align', label: 'Product card alignment' },
  { path: 'productCard.showVendor', label: 'Show vendor on cards' },
  { path: 'productCard.showQuickAdd', label: 'Quick add button' },
  { path: 'productCard.hoverEffect', label: 'Card hover effect' },
  { path: 'productCard.imageFrame', label: 'Product image frame' },
  { path: 'productCard.badgeStyle', label: 'Badge style' },
  { path: 'productCard.nameSize', label: 'Product name size' },
  { path: 'productCard.showSummary', label: 'Product descriptions on cards' },
  { path: 'productCard.summaryStyle', label: 'Product description style' },
  { path: 'productCard.showSku', label: 'SKU on cards' },
  { path: 'productCard.showTag', label: 'First tag as a badge' },
  { path: 'productCard.showStock', label: 'In-stock note' },
  { path: 'header.layout', label: 'Header layout' },
  { path: 'header.surface', label: 'Header colour' },
  { path: 'header.sticky', label: 'Sticky header' },
  { path: 'header.announcement.enabled', label: 'Announcement bar' },
  { path: 'header.announcement.text', label: 'Announcement text' },
  { path: 'header.announcement.href', label: 'Announcement link' },
  { path: 'footer.layout', label: 'Footer layout' },
  { path: 'footer.surface', label: 'Footer colour' },
  { path: 'footer.showNewsletter', label: 'Footer newsletter' },
];

/** The words the editor's own controls use for each stored option. */
const OPTION_LABELS = new Map(
  THEME_GROUPS.flatMap((group) =>
    group.fields.flatMap(({ path, field }) =>
      (field.options ?? []).map((option) => [`${path}=${option.value}`, option.label] as const),
    ),
  ),
);

/** Colours the engine picks until the merchant does. */
const isAutomatic = (path: string): boolean =>
  path === 'brand.colorOnBrand' || /^surfaces\.\w+\.(?:text|accent|note)$/.test(path);

/**
 * Render a theme value as something a merchant would recognise.
 * @param path - The dotted theme path the value came from
 * @param value - The raw value
 * @returns A display string
 */
function displayValue(path: string, value: unknown): string {
  if (value === undefined || value === null || value === '') {
    return isAutomatic(path) ? 'automatic' : 'not set';
  }
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (path === 'preset') {
    return PRESETS[String(value)]?.name ?? String(value);
  }
  if (path.endsWith('Font')) {
    if (value === 'body') return 'Same as body text';
    return FONTS[value as keyof typeof FONTS]?.label ?? String(value);
  }
  if (IMAGE_PATHS.has(path)) return 'your image';
  return OPTION_LABELS.get(`${path}=${String(value)}`) ?? String(value);
}

/**
 * Diff the theme halves of two documents.
 * @param before - The published theme patch
 * @param after - The draft theme patch
 * @returns One entry per named field that changed
 */
function diffTheme(before: StorefrontThemeInput, after: StorefrontThemeInput): DiffEntry[] {
  const entries: DiffEntry[] = [];
  // A setting never touched still has a value, from the preset. "Rounded" says more than "not set".
  const [servedBefore, servedAfter] = [resolveTheme(before), resolveTheme(after)];
  const shown = (path: string, own: unknown, served: unknown): string =>
    displayValue(path, own ?? (isAutomatic(path) ? undefined : getIn(served, path)));

  for (const field of THEME_FIELDS) {
    const from = getIn(before, field.path);
    const to = getIn(after, field.path);
    // A field cleared again and a field never touched both read as "not set".
    if (JSON.stringify(from === '' ? undefined : from) === JSON.stringify(to === '' ? undefined : to)) {
      continue;
    }
    entries.push({
      group: 'Theme',
      label: field.label,
      from: shown(field.path, from, servedBefore),
      to: shown(field.path, to, servedAfter),
      kind: field.kind === 'color' ? 'color' : 'text',
    });
  }
  return entries;
}

/**
 * Label a section for the diff list.
 * @param section - The section
 * @returns Its registry label, falling back to its type
 */
function sectionLabel(section: Section): string {
  return getSectionDefinition(section.type)?.label ?? section.type;
}

/** At most this many setting names in one line. */
const NAMED_CHANGES = 3;

/** What a group of settings is called when it changed. `devices` says its new value instead. */
const GROUP_PHRASE = {
  style: 'Restyled',
  background: 'Changed the image behind',
  cards: 'Restyled the cards in',
} as const;

/**
 * Say what changed inside one section, content apart from looks.
 * @param before - The published section
 * @param after - The draft of the same section
 * @returns One line for its content, and one for each part of its look
 */
function describeSectionEdit(before: Section, after: Section): string[] {
  const name = `"${sectionLabel(after)}"`;
  const schema = getSectionDefinition(after.type)?.settingsSchema ?? [];
  const value = (section: Section, field: SettingField): unknown =>
    section.settings[field.id] ?? field.default;
  const changed = schema.filter(
    (field) => JSON.stringify(value(before, field)) !== JSON.stringify(value(after, field)),
  );

  const lines: string[] = [];
  if (changed.some((field) => !field.group)) lines.push(`Edited ${name}`);

  for (const group of ['style', 'background', 'cards'] as const) {
    const inGroup = changed.filter((field) => field.group === group);
    if (inGroup.length === 0) continue;
    // Turning the image off hides its other settings; naming them would only puzzle.
    const visible = inGroup.filter((field) => isFieldVisible(field, after.settings, schema));
    const names = (visible.length > 0 ? visible : inGroup).map((field) => field.label.toLowerCase());
    const rest = names.length - NAMED_CHANGES;
    const list = names.slice(0, NAMED_CHANGES).join(', ') + (rest > 0 ? ` and ${rest} more` : '');
    lines.push(`${GROUP_PHRASE[group]} ${name}: ${list}`);
  }

  for (const field of changed.filter((entry) => entry.group === 'devices')) {
    const option = field.options?.find((entry) => entry.value === value(after, field));
    lines.push(`${name} now shows ${option?.label.toLowerCase() ?? 'on different devices'}`);
  }

  // Stored differently in a way no setting explains: still a change the merchant is publishing.
  return lines.length > 0 ? lines : [`Edited ${name}`];
}

/**
 * Diff the section halves of two documents.
 * @param before - The published section list
 * @param after - The draft section list
 * @returns Entries for additions, removals, edits, reorders and visibility flips
 */
function diffSections(before: Section[], after: Section[]): DiffEntry[] {
  const entries: DiffEntry[] = [];
  const beforeById = new Map(before.map((section) => [section.id, section]));
  const afterById = new Map(after.map((section) => [section.id, section]));

  for (const section of after) {
    const previous = beforeById.get(section.id);
    if (!previous) {
      entries.push({ group: 'Sections', label: `Added "${sectionLabel(section)}"` });
      continue;
    }
    if (previous.enabled !== section.enabled) {
      entries.push({
        group: 'Sections',
        label: `${section.enabled ? 'Showed' : 'Hid'} "${sectionLabel(section)}"`,
      });
    }
    if (JSON.stringify(previous.settings) !== JSON.stringify(section.settings)) {
      for (const label of describeSectionEdit(previous, section)) {
        entries.push({ group: 'Sections', label });
      }
    }
  }

  for (const section of before) {
    if (!afterById.has(section.id)) {
      entries.push({ group: 'Sections', label: `Removed "${sectionLabel(section)}"` });
    }
  }

  // Report a reorder only when the sections common to both lists changed their
  // relative order — otherwise every add or remove would also read as a reorder.
  const commonBefore = before.filter((s) => afterById.has(s.id)).map((s) => s.id);
  const commonAfter = after.filter((s) => beforeById.has(s.id)).map((s) => s.id);
  if (commonBefore.join('|') !== commonAfter.join('|')) {
    entries.push({ group: 'Sections', label: 'Reordered the home page' });
  }

  return entries;
}

/**
 * Diff two customizer documents into a list a merchant can read.
 * @param before - What the live storefront currently serves
 * @param after - What publishing would make live
 * @returns Every change worth mentioning, grouped
 */
export function diffDocs(before: CustomizerDoc | null, after: CustomizerDoc): DiffEntry[] {
  if (!before) {
    return [{ group: 'Theme', label: 'Publishing this storefront for the first time.' }];
  }

  const entries = [
    ...diffTheme(before.theme, after.theme),
    ...diffSections(before.sections, after.sections),
  ];

  const cssBefore = (before.theme.custom?.css ?? '').trim();
  const cssAfter = (after.theme.custom?.css ?? '').trim();
  if (cssBefore !== cssAfter) {
    entries.push({
      group: 'Custom CSS',
      label:
        cssAfter.length === 0
          ? 'Removed your custom CSS'
          : cssBefore.length === 0
            ? `Added ${cssAfter.length} characters of custom CSS`
            : `Changed your custom CSS (${cssBefore.length} → ${cssAfter.length} characters)`,
    });
  }

  return entries;
}
