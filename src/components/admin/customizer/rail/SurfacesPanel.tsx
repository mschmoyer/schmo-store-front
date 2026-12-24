'use client';

/**
 * The surfaces panel: the card, and two colours of the merchant's own.
 *
 * Each is shown as it will look before its fields, because the point of a surface is the set of
 * colours the engine works out for it, and most of those are never typed in by anyone.
 */

import * as React from 'react';
import { IconPlus } from '@tabler/icons-react';

import { surfaceGround, type ResolvedTheme } from '@/lib/storefront-theme';

import { SURFACE_NAMES } from '../controls/SurfaceSelect';
import { getIn } from '../state/reducer';
import { suggestSurface } from './surface-suggestions';
import { SurfaceSample } from './SurfaceSample';
import { ThemeFieldsPanel, type ThemeFieldsPanelProps } from './ThemeFieldsPanel';
import { SURFACE_FIELDS, type EditableSurface } from './themeSchema';
import railStyles from '../Customizer.module.css';
import controlStyles from '../controls/controls.module.css';
import styles from './surfaces.module.css';

const SURFACES: ReadonlyArray<{ id: EditableSurface; name: string; about: string }> = [
  { id: 'card', name: 'Card', about: 'Product, review and question cards.' },
  { id: 'one', name: SURFACE_NAMES.one, about: 'Yours to use for sections, cards, the header or the footer.' },
  { id: 'two', name: SURFACE_NAMES.two, about: 'A second colour of your own.' },
];

export interface SurfacesPanelProps extends Omit<ThemeFieldsPanelProps, 'fields'> {
  /** Brings the storefront's font variables into scope for the samples. */
  fontScopeClassName?: string;
}

/**
 * Edit every surface.
 * @param props - {@link SurfacesPanelProps}
 * @returns One block per surface: a sample and its fields, or a way to start
 */
export function SurfacesPanel({
  fontScopeClassName,
  ...panel
}: SurfacesPanelProps): React.ReactElement {
  const theme = panel.resolved as unknown as ResolvedTheme;
  const root = React.useRef<HTMLDivElement>(null);
  /** The button pressed is replaced by what it made, so focus is handed on. */
  const focusOn = React.useRef<EditableSurface | null>(null);

  React.useEffect(() => {
    if (!focusOn.current) return;
    root.current?.querySelector<HTMLElement>(`[data-surface-name="${focusOn.current}"]`)?.focus();
    focusOn.current = null;
  });

  return (
    <div ref={root}>
      <div className={railStyles.railGroup}>
        <p className={railStyles.railHint}>
          A surface is a background with its own text, button and link colours. Whatever you pick,
          your shop adjusts them until they are easy to read.
        </p>
      </div>

      {SURFACES.map(({ id, name, about }) => {
        const ready = surfaceGround(theme, id) !== null;
        const suggestion = id === 'card' || ready ? null : suggestSurface(theme, id);
        const mine = id !== 'card' && getIn(panel.theme, `surfaces.${id}`) !== undefined;

        return (
          <section
            key={id}
            className={railStyles.railGroup}
            aria-labelledby={`surface-${id}-name`}
          >
            <div className={styles.head}>
              <h3
                id={`surface-${id}-name`}
                data-surface-name={id}
                tabIndex={-1}
                className={styles.name}
              >
                {name}
              </h3>
              {ready && mine ? (
                <button
                  type="button"
                  className={controlStyles.linkButton}
                  aria-label={`Remove ${name}`}
                  onClick={() => {
                    focusOn.current = id;
                    panel.onChange(`surfaces.${id}`, undefined);
                  }}
                >
                  Remove
                </button>
              ) : null}
            </div>
            <p className={railStyles.railHint}>{about}</p>

            {ready ? (
              <>
                <SurfaceSample
                  theme={theme}
                  id={id}
                  name={name}
                  fontScopeClassName={fontScopeClassName}
                />
                <ThemeFieldsPanel {...panel} fields={SURFACE_FIELDS[id]} />
              </>
            ) : (
              <button
                type="button"
                className={styles.start}
                onClick={() => {
                  focusOn.current = id;
                  panel.onChange(`surfaces.${id}.background`, suggestion);
                }}
              >
                <span
                  className={styles.startSwatch}
                  style={{ '--_ground': suggestion } as React.CSSProperties}
                  aria-hidden="true"
                />
                <span className={styles.startText}>
                  <span className={styles.startTitle}>Set up {name}</span>
                  <span className={styles.startSub}>
                    Starts from a colour that suits your palette
                  </span>
                </span>
                <IconPlus size={16} aria-hidden="true" />
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
