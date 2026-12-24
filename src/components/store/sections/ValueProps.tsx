import type * as React from 'react';

import { list, num, pick, str } from '@/app/store/_lib/settings';

import { cx } from '../ui';
import { cardLook } from '../ui/cards';
import { itemIcon } from '../ui/item-icons';
import { SectionBand } from './SectionBand';
import type { SectionProps } from './types';
import styles from './Sections.module.css';

/**
 * Short reasons to buy here.
 *
 * Three styles: `plain` and `cards` are grids; `bar` is a compact reassurance
 * strip that hides the body copy and shows only icon plus title, which is what
 * makes it read as chrome rather than as a feature section.
 *
 * @param props - {@link SectionProps}
 * @returns The band, or null when no items are configured
 */
export function ValueProps({ section, ctx }: SectionProps) {
  const { settings } = section;
  const items = list(settings, 'items', 8);
  if (items.length === 0) return null;

  const style = pick(settings, 'style', ['plain', 'cards', 'bar'] as const, 'plain');
  const heading = str(settings, 'heading');
  const columns = num(settings, 'columns', 3, 2, 4);
  const isBar = style === 'bar';
  const look = style === 'cards' ? cardLook(ctx.theme, settings) : {};

  const props = items.map((item, index) => {
    const Icon = itemIcon(item.icon);
    const title = typeof item.title === 'string' ? item.title : '';
    const body = typeof item.body === 'string' ? item.body : '';
    if (!title && !body) return null;

    return (
      <div
        key={index}
        {...look}
        className={cx(styles.prop, style === 'cards' && styles.propCard, look.className)}
      >
        <span className={styles.propIcon} aria-hidden="true">
          <Icon size={isBar ? 20 : 26} />
        </span>
        {title ? <span className={styles.propTitle}>{title}</span> : null}
        {body ? <span className={styles.propBody}>{body}</span> : null}
      </div>
    );
  });

  return (
    <SectionBand section={section} ctx={ctx} tight={isBar} title={{ heading, align: 'center' }}>
      <div
        className={isBar ? styles.propsBar : styles.props}
        style={isBar ? undefined : ({ '--_cols': columns } as React.CSSProperties)}
      >
        {props}
      </div>
    </SectionBand>
  );
}
