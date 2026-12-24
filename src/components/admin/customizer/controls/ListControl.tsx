'use client';

/**
 * Editor for a repeatable setting: questions, testimonials, logos.
 *
 * Each item is a small form built from the field's own `itemFields`, through the same controls as
 * everything else. It used to guess the shape from the data and pick a one-line or a tall box by how
 * long the text was, so the 61st character swapped one for the other and took the cursor with it.
 */

import * as React from 'react';
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronRight,
  IconPlus,
  IconTrash,
} from '@tabler/icons-react';

import { itemIcon } from '@/components/store/ui/item-icons';
import { Button } from '@/components/ui';
import { SETTING_LIMITS, isFieldVisible, type SettingField } from '@/lib/storefront-theme';

import { moveItem } from '../state/reducer';
import { controlFor } from './registry';
import type { SettingControlProps } from './types';
import styles from './controls.module.css';
import listStyles from './list.module.css';

type ListItem = Record<string, unknown>;

/** Where focus belongs after a row is added, moved or removed. */
type FocusTarget = { row: number; part: 'field' | 'up' | 'down' | 'toggle' } | 'add';

/**
 * Read the value as an array of objects.
 * @param value - The raw setting value
 * @returns The array, or an empty one
 */
function asItems(value: unknown): ListItem[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is ListItem => typeof item === 'object' && item !== null && !Array.isArray(item),
  );
}

/**
 * What to call one item: the first words written in it.
 * @param item - The stored item
 * @param fields - The list's item fields
 * @returns The text, or an empty string when nothing is written yet
 */
function itemTitle(item: ListItem, fields: readonly SettingField[]): string {
  for (const field of fields) {
    if (field.type !== 'text' && field.type !== 'textarea') continue;
    const text = item[field.id];
    if (typeof text === 'string' && text.trim()) return text.trim();
  }
  return '';
}

/**
 * A blank item, from each field's default.
 * @param fields - The list's item fields
 * @returns The new item
 */
function blankItem(fields: readonly SettingField[]): ListItem {
  return Object.fromEntries(fields.map((field) => [field.id, field.default]));
}

/**
 * The item's own picture, so a row of logos can be told apart.
 * @param props - The item and its fields
 * @returns An icon, a thumbnail, or nothing for a list without either
 */
function ItemMark({
  item,
  fields,
}: {
  item: ListItem;
  fields: readonly SettingField[];
}): React.ReactElement | null {
  const field = fields.find((entry) => entry.type === 'icon' || entry.type === 'image');
  if (!field) return null;
  const value = item[field.id];
  if (field.type === 'image') {
    return (
      <span className={listStyles.mark} aria-hidden="true">
        {typeof value === 'string' && value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={value} alt="" />
        ) : null}
      </span>
    );
  }
  // `createElement`, because naming it in render would read as declaring a component there.
  return (
    <span className={listStyles.mark} aria-hidden="true">
      {React.createElement(itemIcon(value), { size: 16 })}
    </span>
  );
}

/**
 * Editor for a list of small records.
 * @param props - {@link SettingControlProps}
 * @returns A labelled list of rows that open into forms
 */
export function ListControl({
  field,
  value,
  onChange,
  controlId,
  notice,
  disabled,
}: SettingControlProps): React.ReactElement {
  const items = asItems(value);
  const fields = field.itemFields ?? [];
  const name = field.itemName ?? 'item';
  const max = field.maxItems ?? SETTING_LIMITS.listItems;

  // Items have no id of their own. These follow them through a move, so an open row stays open and a
  // half-typed colour stays with its item.
  const [ids, setIds] = React.useState<number[]>(() => items.map((_, index) => index));
  const [nextId, setNextId] = React.useState(items.length);
  const [open, setOpen] = React.useState<ReadonlySet<number>>(
    () => new Set(items.length === 1 ? [0] : []),
  );
  const [announcement, setAnnouncement] = React.useState('');

  // Undo or a preset can change the length from outside.
  if (ids.length !== items.length) {
    setIds(items.map((_, index) => ids[index] ?? nextId + index));
    setNextId(nextId + items.length);
  }

  const root = React.useRef<HTMLDivElement>(null);
  const focus = React.useRef<FocusTarget | null>(null);
  React.useEffect(() => {
    const target = focus.current;
    if (!target || !root.current) return;
    focus.current = null;
    if (target === 'add') {
      root.current.querySelector<HTMLElement>('[data-part="add"]')?.focus();
      return;
    }
    const row = root.current.querySelector(`[data-row="${target.row}"]`);
    const wanted =
      target.part === 'field'
        ? row
            ?.querySelector('[data-part="form"]')
            ?.querySelector<HTMLElement>('input:not([type="file"]), textarea, select, button')
        : row?.querySelector<HTMLButtonElement>(`[data-part="${target.part}"]:not(:disabled)`);
    // A row moved to an end has that direction disabled, and focus must not fall off the page.
    (wanted ?? row?.querySelector<HTMLElement>('[data-part="toggle"]'))?.focus();
  });

  const cap = name.charAt(0).toUpperCase() + name.slice(1);

  /** Open or close one row. */
  const toggle = (id: number): void => {
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  };

  /** Add a blank item, open it, and put the cursor in it. */
  const add = (): void => {
    setIds([...ids, nextId]);
    setNextId(nextId + 1);
    setOpen((current) => new Set(current).add(nextId));
    focus.current = { row: nextId, part: 'field' };
    setAnnouncement(`${cap} ${items.length + 1} added`);
    onChange([...items, blankItem(fields)]);
  };

  /** Move a row one place. */
  const move = (index: number, to: number): void => {
    setIds(moveItem(ids, index, to));
    focus.current = { row: ids[index], part: to < index ? 'up' : 'down' };
    setAnnouncement(`Moved to ${to + 1} of ${items.length}`);
    onChange(moveItem(items, index, to));
  };

  /** Remove a row, leaving focus on its neighbour. */
  const remove = (index: number): void => {
    const neighbour = ids[index + 1] ?? ids[index - 1];
    setIds(ids.filter((_, position) => position !== index));
    focus.current = neighbour === undefined ? 'add' : { row: neighbour, part: 'toggle' };
    setAnnouncement(`${cap} ${index + 1} removed`);
    onChange(items.filter((_, position) => position !== index));
  };

  return (
    <div className={styles.field} ref={root} role="group" aria-labelledby={`${controlId}-label`}>
      <div className={styles.fieldRow}>
        <span className={styles.label} id={`${controlId}-label`}>
          {field.label}
        </span>
        <span className={styles.counter}>
          <span aria-hidden="true">
            {items.length}/{max}
          </span>
          <span className={listStyles.srOnly}>
            {items.length} of {max}
          </span>
        </span>
      </div>
      {field.help ? <span className={styles.help}>{field.help}</span> : null}

      {items.length > 0 ? (
        <ul className={listStyles.items}>
          {items.map((item, index) => {
            const id = ids[index] ?? nextId + index;
            const expanded = open.has(id);
            const title = itemTitle(item, fields);
            const label = `${name} ${index + 1}`;
            return (
              <li className={listStyles.item} key={id} data-row={id}>
                <div className={listStyles.head}>
                  <button
                    type="button"
                    className={listStyles.toggle}
                    data-part="toggle"
                    aria-expanded={expanded}
                    aria-controls={`${controlId}-${id}-form`}
                    onClick={() => toggle(id)}
                  >
                    <IconChevronRight size={14} className={listStyles.chevron} aria-hidden="true" />
                    <ItemMark item={item} fields={fields} />
                    <span className={listStyles.srOnly}>{`${cap} ${index + 1}: `}</span>
                    <span className={title ? listStyles.title : listStyles.untitled}>
                      {title || `Empty ${name}`}
                    </span>
                  </button>
                  <span className={listStyles.tools}>
                    <button
                      type="button"
                      className={styles.tinyButton}
                      data-part="up"
                      aria-label={`Move ${label} up`}
                      disabled={disabled || index === 0}
                      onClick={() => move(index, index - 1)}
                    >
                      <IconArrowUp size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className={styles.tinyButton}
                      data-part="down"
                      aria-label={`Move ${label} down`}
                      disabled={disabled || index === items.length - 1}
                      onClick={() => move(index, index + 1)}
                    >
                      <IconArrowDown size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className={`${styles.tinyButton} ${styles.tinyButtonDanger}`}
                      aria-label={`Remove ${label}`}
                      disabled={disabled}
                      onClick={() => remove(index)}
                    >
                      <IconTrash size={14} aria-hidden="true" />
                    </button>
                  </span>
                </div>

                <div
                  id={`${controlId}-${id}-form`}
                  className={listStyles.form}
                  data-part="form"
                  hidden={!expanded}
                >
                  {expanded
                    ? fields
                        .filter((entry) => isFieldVisible(entry, item, fields))
                        .map((entry) => {
                          const Control = controlFor(entry);
                          const stored = item[entry.id];
                          return (
                            <Control
                              key={entry.id}
                              field={entry}
                              value={stored === undefined ? entry.default : stored}
                              controlId={`${controlId}-${id}-${entry.id}`}
                              disabled={disabled}
                              // Spread, so keys an older version stored survive an edit.
                              onChange={(next) =>
                                onChange(
                                  items.map((other, position) =>
                                    position === index ? { ...other, [entry.id]: next } : other,
                                  ),
                                )
                              }
                            />
                          );
                        })
                    : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className={listStyles.empty}>Nothing here yet. Add your first {name}.</p>
      )}

      <Button
        variant="secondary"
        size="sm"
        data-part="add"
        disabled={disabled || items.length >= max}
        leftIcon={<IconPlus size={14} aria-hidden="true" />}
        onClick={add}
      >
        Add {name}
      </Button>
      {items.length >= max ? (
        <span className={styles.help}>That is the most this section shows.</span>
      ) : null}
      <span className={listStyles.srOnly} role="status">
        {announcement}
      </span>
      {notice}
    </div>
  );
}
