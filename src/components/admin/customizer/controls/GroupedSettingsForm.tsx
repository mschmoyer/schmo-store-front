'use client';

/**
 * A section's settings: its content first, then everything about how it looks, folded away.
 *
 * Every section takes some twenty style settings. Folded, each group still says when something in it
 * has been changed, so a merchant can find what they did.
 */

import * as React from 'react';
import { IconChevronRight } from '@tabler/icons-react';

import { Badge } from '@/components/ui';
import { isFieldVisible, type SettingField, type SettingGroup } from '@/lib/storefront-theme';

import { SettingsForm } from './SettingsForm';
import styles from './controls.module.css';
import groupStyles from './groups.module.css';

/** The groups in the order they are shown, in a merchant's words. */
export const SETTING_GROUPS: ReadonlyArray<{ id: SettingGroup; label: string; hint: string }> = [
  { id: 'style', label: 'Style', hint: 'Colour, spacing, width and heading' },
  { id: 'background', label: 'Image behind', hint: 'A picture or pattern under this section' },
  { id: 'cards', label: 'Cards', hint: 'How the cards in this section are dressed' },
  { id: 'devices', label: 'Devices', hint: 'Where this section shows' },
];

/**
 * The fields whose stored value is not the default.
 * @param fields - Fields to look at
 * @param values - The section's settings
 * @returns The changed ones
 */
export function changedFields(
  fields: readonly SettingField[],
  values: Record<string, unknown>,
): SettingField[] {
  return fields.filter((field) => {
    const value = values[field.id];
    return value !== undefined && JSON.stringify(value) !== JSON.stringify(field.default);
  });
}

/**
 * Put the shared label and intro beside the heading they belong to. They are appended to every
 * schema, which left them below a list of twenty questions.
 * @param fields - The content fields in schema order
 * @returns The same fields, in reading order
 */
function inReadingOrder(fields: SettingField[]): SettingField[] {
  const shared = (id: string): SettingField[] => fields.filter((field) => field.id === id);
  if (shared('heading').length === 0) return fields;
  return fields.flatMap((field) => {
    if (field.id === 'heading') return [...shared('kicker'), field, ...shared('intro')];
    return field.id === 'kicker' || field.id === 'intro' ? [] : [field];
  });
}

export interface GroupedSettingsFormProps {
  schema: SettingField[];
  values: Record<string, unknown>;
  /**
   * Report a change.
   * @param fieldId - Which field changed
   * @param value - Its new value
   * @param mergeKey - Shared by changes that should undo together
   */
  onChange: (fieldId: string, value: unknown, mergeKey?: string) => void;
  idPrefix: string;
  /** Which groups are open. Owned by the caller, so it outlives moving to another section. */
  openGroups: ReadonlySet<SettingGroup>;
  /**
   * Open or close a group.
   * @param group - The group
   */
  onToggleGroup: (group: SettingGroup) => void;
}

/**
 * Content fields, then a disclosure per group.
 * @param props - {@link GroupedSettingsFormProps}
 * @returns The section's whole form
 */
export function GroupedSettingsForm({
  schema,
  values,
  onChange,
  idPrefix,
  openGroups,
  onToggleGroup,
}: GroupedSettingsFormProps): React.ReactElement {
  const content = inReadingOrder(schema.filter((field) => !field.group));

  return (
    <>
      {content.length > 0 ? (
        <div className={groupStyles.content}>
          <SettingsForm
            schema={content}
            siblings={schema}
            values={values}
            idPrefix={idPrefix}
            onChange={onChange}
          />
        </div>
      ) : null}

      {SETTING_GROUPS.map(({ id, label, hint }) => {
        const fields = schema.filter((field) => field.group === id);
        if (fields.length === 0) return null;

        const open = openGroups.has(id);
        const changed = changedFields(fields, values);
        // A setting whose control is hidden is having no effect, so it is not worth a mention.
        const showing = changed.filter((field) => isFieldVisible(field, values, schema)).length;
        const panelId = `${idPrefix}-${id}-panel`;

        return (
          <section className={groupStyles.group} key={id} aria-labelledby={`${panelId}-title`}>
            <div className={groupStyles.head}>
              <h3 className={groupStyles.heading}>
                <button
                  type="button"
                  className={groupStyles.toggle}
                  aria-expanded={open}
                  aria-controls={panelId}
                  aria-describedby={`${panelId}-hint`}
                  onClick={() => onToggleGroup(id)}
                >
                  <IconChevronRight size={15} className={groupStyles.chevron} aria-hidden="true" />
                  <span className={groupStyles.label} id={`${panelId}-title`}>
                    {label}
                  </span>
                </button>
              </h3>
              {showing > 0 ? (
                <>
                  <Badge tone="neutral" size="sm">
                    {showing} changed
                  </Badge>
                  <button
                    type="button"
                    className={styles.linkButton}
                    aria-label={`Reset ${label}`}
                    onClick={() => {
                      const step = `${idPrefix}:reset:${id}`;
                      for (const field of changed) onChange(field.id, field.default, step);
                    }}
                  >
                    Reset
                  </button>
                </>
              ) : null}
            </div>
            <p className={groupStyles.hint} id={`${panelId}-hint`} hidden={open}>
              {hint}
            </p>
            <div id={panelId} className={groupStyles.panel} hidden={!open}>
              {open ? (
                <SettingsForm
                  schema={fields}
                  siblings={schema}
                  values={values}
                  idPrefix={idPrefix}
                  onChange={onChange}
                />
              ) : null}
            </div>
          </section>
        );
      })}
    </>
  );
}
