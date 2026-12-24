import { resolveTheme, usableGround, type StorefrontThemeInput } from '@/lib/storefront-theme';

/**
 * The theme settings that decide the storefront's markup rather than its style sheet.
 *
 * The preview repaints CSS as the merchant types, but cannot add a badge or tape a card: those wait
 * for the server to render the saved draft again.
 *
 * @param theme - The saved theme
 * @returns A value that differs whenever the preview needs that render
 */
export function serverRendered(theme: StorefrontThemeInput): unknown {
  const resolved = resolveTheme(theme);
  return [
    resolved.cards,
    resolved.header,
    // Not the title or the icons, which a page cannot show.
    [resolved.identity?.logo, resolved.identity?.logoSize, resolved.identity?.showName],
    resolved.footer,
    resolved.productCard,
    // Setting up a surface moves everything already asking for it.
    usableGround(resolved, 'one', 'page'),
    usableGround(resolved, 'two', 'page'),
  ];
}
