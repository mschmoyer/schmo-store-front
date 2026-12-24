import { IconCheck, IconX } from '@tabler/icons-react';

import { bool, list, str } from '@/app/store/_lib/settings';
import { usableGround } from '@/lib/storefront-theme';

import { cx, storeUi } from '../ui';
import { cardLook } from '../ui/cards';
import { SectionBand } from './SectionBand';
import type { SectionProps } from './types';
import styles from './Comparison.module.css';

/** A cell: `yes` and `no` become marks, with the word still there for screen readers. */
function Cell({ value }: { value: string }) {
  const word = value.toLowerCase();
  if (word !== 'yes' && word !== 'no') {
    return value ? <>{value}</> : <span className={storeUi.srOnly}>Not listed</span>;
  }
  const Icon = word === 'yes' ? IconCheck : IconX;
  return (
    <>
      <Icon size={22} className={word === 'yes' ? styles.yes : styles.no} aria-hidden="true" />
      <span className={storeUi.srOnly}>{word === 'yes' ? 'Yes' : 'No'}</span>
    </>
  );
}

/**
 * Options side by side, as a real table.
 *
 * Wider than a phone, it scrolls inside its own region with the row labels held in place, so the
 * page never moves sideways and the table keeps its header associations.
 *
 * @param props - {@link SectionProps}
 * @returns The band, or null without at least one column and one row
 */
export function Comparison({ section, ctx }: SectionProps) {
  const { settings } = section;
  const columns = list(settings, 'columns', 4)
    .map((item) => ({ name: str(item, 'name'), highlight: bool(item, 'highlight') }))
    .filter((column) => column.name);
  const rows = list(settings, 'rows', 20).filter((row) => str(row, 'label'));
  if (columns.length === 0 || rows.length === 0) return null;

  const heading = str(settings, 'heading');
  const described = str(settings, 'caption');
  const captionId = `${section.id}-caption`;
  const look = cardLook(ctx.theme, settings);
  const marked = usableGround(ctx.theme, 'brand', 'card');

  return (
    <SectionBand section={section} ctx={ctx} title={{ heading, align: 'center' }}>
      <div {...look} className={cx(styles.card, look.className)}>
        {/* Focusable, so a keyboard can scroll what does not fit. */}
        <div className={styles.scroll} role="region" aria-labelledby={captionId} tabIndex={0}>
          <table className={styles.table} data-columns={columns.length}>
            <caption id={captionId} className={described ? styles.caption : storeUi.srOnly}>
              {described || heading || 'Comparison'}
            </caption>
            <thead>
              <tr>
                <th scope="col" className={styles.label}>
                  <span className={storeUi.srOnly}>Feature</span>
                </th>
                {columns.map((column, index) => (
                  <th
                    key={index}
                    scope="col"
                    className={column.highlight ? styles.markedHead : undefined}
                    data-surface={column.highlight ? marked : undefined}
                  >
                    {column.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  <th scope="row" className={styles.label}>
                    {str(row, 'label')}
                  </th>
                  {columns.map((column, index) => (
                    <td key={index} className={column.highlight ? styles.marked : undefined}>
                      <Cell value={str(row, `cell${index + 1}`)} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </SectionBand>
  );
}
