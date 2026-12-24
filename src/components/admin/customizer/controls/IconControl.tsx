'use client';

/**
 * Icon picker: a searchable grid of the icons the storefront can draw.
 *
 * It used to be a text box asking for the name of a library export.
 */

import * as React from 'react';
import { IconBan, IconChevronDown } from '@tabler/icons-react';

import { ITEM_ICONS, findItemIcon, itemIcon } from '@/components/store/ui/item-icons';
import { Input } from '@/components/ui';

import { asText } from './BasicControls';
import type { SettingControlProps } from './types';
import fieldStyles from './controls.module.css';
import styles from './choices.module.css';

/**
 * The current icon, and a grid to change it.
 * @param props - {@link SettingControlProps}
 * @returns A labelled disclosure holding the grid
 */
export function IconControl({
  field,
  value,
  onChange,
  controlId,
  notice,
  disabled,
}: SettingControlProps): React.ReactElement {
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const stored = asText(value, field.default);
  const current = findItemIcon(stored);
  // Where the default is no icon, leaving it out has to stay possible.
  const optional = field.default === '';

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = ITEM_ICONS.filter(({ label, keywords }) => {
    const haystack = `${label} ${keywords}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });

  return (
    <div className={fieldStyles.field}>
      <span className={fieldStyles.label} id={`${controlId}-label`}>
        {field.label}
      </span>
      <button
        type="button"
        id={controlId}
        className={styles.iconTrigger}
        aria-expanded={open}
        aria-controls={`${controlId}-grid`}
        aria-labelledby={`${controlId}-label ${controlId}`}
        disabled={disabled}
        onClick={() => setOpen((on) => !on)}
      >
        <span className={styles.iconCurrent} aria-hidden="true">
          {React.createElement(optional && !current ? IconBan : itemIcon(stored), { size: 18 })}
        </span>
        <span className={styles.iconName}>{current?.label ?? (optional ? 'No icon' : 'Choose an icon')}</span>
        <IconChevronDown size={15} className={styles.chevron} aria-hidden="true" />
      </button>

      <div id={`${controlId}-grid`} className={styles.iconPanel} hidden={!open}>
        {open ? (
          <>
            <Input
              id={`${controlId}-search`}
              type="search"
              size="sm"
              aria-label="Search icons"
              placeholder="Search, such as gift or returns"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
            />
            <div
              className={styles.iconGrid}
              role="radiogroup"
              aria-labelledby={`${controlId}-label`}
            >
              {optional && words.length === 0 ? (
                <label className={styles.iconOption} title="No icon">
                  <input
                    type="radio"
                    className={styles.tileInput}
                    name={`${controlId}-icon`}
                    aria-label="No icon"
                    checked={!current}
                    onChange={() => onChange('')}
                  />
                  <span className={styles.iconFace} aria-hidden="true">
                    <IconBan size={20} />
                  </span>
                </label>
              ) : null}
              {matches.map(({ name, label, Icon }) => (
                <label key={name} className={styles.iconOption} title={label}>
                  <input
                    type="radio"
                    className={styles.tileInput}
                    name={`${controlId}-icon`}
                    aria-label={label}
                    checked={name === stored}
                    onChange={() => onChange(name)}
                  />
                  <span className={styles.iconFace} aria-hidden="true">
                    <Icon size={20} />
                  </span>
                </label>
              ))}
            </div>
            <p className={fieldStyles.help} role="status">
              {matches.length === 0
                ? 'No icon matches. Try a simpler word.'
                : words.length > 0
                  ? `${matches.length} ${matches.length === 1 ? 'icon' : 'icons'}`
                  : null}
            </p>
          </>
        ) : null}
      </div>
      {field.help ? <span className={fieldStyles.help}>{field.help}</span> : null}
      {notice}
    </div>
  );
}
