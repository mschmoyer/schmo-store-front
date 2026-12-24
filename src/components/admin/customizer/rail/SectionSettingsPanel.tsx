'use client';

/**
 * One section's settings, generated entirely from its registry schema.
 *
 * There is no per-type branch here and there is no per-type file anywhere.
 * `SECTION_REGISTRY[section.type].settingsSchema` goes in, a working form comes
 * out — which is the whole point of spec section 8.
 */

import * as React from 'react';
import { IconCopy, IconEye, IconEyeOff, IconTrash } from '@tabler/icons-react';

import { Button } from '@/components/ui';
import {
  getSectionDefinition,
  retiredSamplesIn,
  shopperSections,
  withoutRetiredSamples,
  type Section,
  type SettingGroup,
} from '@/lib/storefront-theme';

import { GroupedSettingsForm } from '../controls/GroupedSettingsForm';
import styles from '../Customizer.module.css';

export interface SectionSettingsPanelProps {
  section: Section;
  /** Whether this is the home page, where shoppers never see a prompt nobody filled in. */
  isHome?: boolean;
  /**
   * Change one setting.
   * @param fieldId - The schema field id
   * @param value - Its new value
   * @param mergeKey - Shared by changes that should undo together
   */
  onChange: (fieldId: string, value: unknown, mergeKey?: string) => void;
  onToggle: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  canDuplicate: boolean;
  /** Which style groups are open. */
  openGroups: ReadonlySet<SettingGroup>;
  /**
   * Open or close a style group.
   * @param group - The group
   */
  onToggleGroup: (group: SettingGroup) => void;
}

/**
 * What of this section shoppers are not being shown, though the merchant can see it here.
 * @param section - The section
 * @param isHome - Whether it is on the home page
 * @returns One sentence or two per reason
 */
function heldBack(section: Section, isHome: boolean): string[] {
  const notes: string[] = [];
  const samples = retiredSamplesIn(section).map((sample) => `“${sample}”`);
  if (samples.length > 0) {
    notes.push(
      section.type === 'testimonials'
        ? `We made these reviews up as samples, so your shop does not show them: ${samples.join(', ')}. Put a real customer's words in, or remove them.`
        : `We wrote these samples, so your shop does not show them: ${samples.join(', ')}. Put your own words in, or clear them.`,
    );
  }
  if (isHome) {
    const [saved] = withoutRetiredSamples([section]);
    const [shown] = shopperSections([section]);
    if (saved && !shown) {
      notes.push('Shoppers do not see this section yet. Replace the text in [brackets] to show it.');
    } else if (JSON.stringify(shown) !== JSON.stringify(saved)) {
      notes.push('Shoppers do not see the parts still in [brackets]. Replace them to show them.');
    }
  }
  return notes;
}

/**
 * The settings panel for one section.
 * @param props - {@link SectionSettingsPanelProps}
 * @returns A generated settings form plus the section's own actions
 */
export function SectionSettingsPanel({
  section,
  isHome = false,
  onChange,
  onToggle,
  onDuplicate,
  onRemove,
  canDuplicate,
  openGroups,
  onToggleGroup,
}: SectionSettingsPanelProps): React.ReactElement {
  const definition = getSectionDefinition(section.type);

  if (!definition) {
    return (
      <div className={styles.railGroup}>
        <p className={styles.railHint}>
          This section has type <code>{section.type}</code>, which this version of the customizer
          does not recognise. It will not be rendered on your storefront. Remove it, or update and
          reload.
        </p>
        <Button variant="destructive" size="sm" onClick={onRemove}>
          Remove this section
        </Button>
      </div>
    );
  }

  return (
    <>
      <div className={styles.railGroup}>
        <p className={styles.railHint}>{definition.description}</p>
        {!section.enabled ? (
          <p className={styles.railWarning}>
            This section is hidden, so it will not appear on your live storefront.
          </p>
        ) : (
          heldBack(section, isHome).map((note) => (
            <p key={note} className={styles.railWarning}>
              {note}
            </p>
          ))
        )}
      </div>

      <div className={styles.railDivided}>
        <GroupedSettingsForm
          // Rows and drafts inside belong to one section.
          key={section.id}
          schema={definition.settingsSchema}
          values={section.settings}
          idPrefix={`section-${section.id}`}
          openGroups={openGroups}
          onToggleGroup={onToggleGroup}
          onChange={onChange}
        />
      </div>

      <div className={styles.railGroup}>
        <span className={styles.railLabel}>This section</span>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button
            variant="secondary"
            size="sm"
            leftIcon={
              section.enabled ? (
                <IconEyeOff size={14} aria-hidden="true" />
              ) : (
                <IconEye size={14} aria-hidden="true" />
              )
            }
            onClick={onToggle}
          >
            {section.enabled ? 'Hide' : 'Show'}
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!canDuplicate}
            leftIcon={<IconCopy size={14} aria-hidden="true" />}
            onClick={onDuplicate}
          >
            Duplicate
          </Button>
          <Button
            variant="destructive"
            size="sm"
            leftIcon={<IconTrash size={14} aria-hidden="true" />}
            onClick={onRemove}
          >
            Remove
          </Button>
        </div>
      </div>
    </>
  );
}
