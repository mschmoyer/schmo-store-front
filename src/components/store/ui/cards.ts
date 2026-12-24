import { pick } from '@/app/store/_lib/settings';
import {
  CARD_DECORATIONS,
  CARD_STYLES,
  CARD_TILTS,
  SURFACE_IDS,
  usableGround,
  type GroundId,
  type ResolvedTheme,
} from '@/lib/storefront-theme';

import { cx } from './index';
import styles from './Cards.module.css';

/** What to spread onto a card: its surface, and how it is dressed. */
export interface CardLook {
  className?: string;
  'data-surface'?: string;
  'data-card'?: string;
  'data-decoration'?: string;
  'data-tilt'?: string;
}

const withTheme = <T extends string>(values: readonly T[]) => ['theme', ...values] as const;

/**
 * How a card should look: the section's own choice, else the shop's.
 *
 * With nothing chosen this only names the surface, so every card keeps its existing styles.
 *
 * @param theme - The resolved theme
 * @param settings - The section's settings; leave out for cards outside a section
 * @param options.open - The item is not normally on a card, so it only gets one when a style is
 *   chosen for it
 * @returns Props for the card element. Merge `className` with the component's own
 */
export function cardLook(
  theme: ResolvedTheme,
  settings: Record<string, unknown> = {},
  { open = false }: { open?: boolean } = {},
): CardLook {
  const shop = theme.cards ?? {};
  const own = {
    style: pick(settings, 'cardStyle', CARD_STYLES, 'theme'),
    surface: pick(settings, 'cardSurface', withTheme(SURFACE_IDS), 'theme'),
    decoration: pick(settings, 'cardDecoration', withTheme(CARD_DECORATIONS), 'theme'),
    tilt: pick(settings, 'cardTilt', withTheme(CARD_TILTS), 'theme'),
  };

  const style = own.style === 'theme' ? (shop.style ?? 'theme') : own.style;
  if (open && style === 'theme') return {};

  const asked = own.surface === 'theme' ? (shop.surface ?? 'card') : own.surface;
  const decoration = own.decoration === 'theme' ? (shop.decoration ?? 'none') : own.decoration;
  const tilt = own.tilt === 'theme' ? (shop.tilt ?? 'none') : own.tilt;
  const surface = usableGround(theme, asked, 'card');
  const dressed = style !== 'theme' || decoration !== 'none' || tilt !== 'none' || surface !== 'card';

  return {
    'data-surface': surface,
    ...(dressed ? { className: cx(styles.card, open && styles.padded) } : {}),
    ...(style === 'theme' ? {} : { 'data-card': style }),
    ...(decoration === 'none' ? {} : { 'data-decoration': decoration }),
    ...(tilt === 'none' ? {} : { 'data-tilt': tilt }),
  };
}

/**
 * The `data-surface` value for the header or footer.
 *
 * @param theme - The resolved theme
 * @param asked - The merchant's choice
 * @returns The surface, or undefined to keep the page's own colours
 */
export function surfaceAttribute(
  theme: ResolvedTheme,
  asked: GroundId = 'page',
): GroundId | undefined {
  const ground = usableGround(theme, asked, 'page');
  return ground === 'page' ? undefined : ground;
}
