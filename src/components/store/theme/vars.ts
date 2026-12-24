import { getImageProps } from 'next/image';

import {
  CONTRAST_TEXT,
  CONTRAST_UI,
  adjustLightness,
  contrastRatio,
  deriveShadowTint,
  deriveTokens,
  ensureContrast,
  ensureOverImage,
  mix,
  pageBackground,
  parseHex,
  rgba,
  scrimFloor,
  toHex,
  SURFACE_IDS,
  fontStack,
  surfaceTokens,
  type PageBackground,
  type PageBackgroundFocus,
  type ResolvedTheme,
  type SurfaceTokens,
} from '@/lib/storefront-theme';

/**
 * Renderer-level custom properties, derived from the theme.
 *
 * The engine emits exactly the tokens in spec section 3 and no more — that list
 * is a contract and this track does not get to grow it. But a *renderer* still
 * needs a few presentation decisions expressed as variables: what a button
 * looks like for `buttons.style`, how a product card aligns, how imagery fits.
 *
 * Those live here under an `--stx-*` prefix (`x` for "extra") so they are
 * visibly not part of the contract, and they are derived purely from the
 * resolved theme's own `--st-*` values. Nothing here invents a color: every
 * value either references an `--st-*` token or is a keyword.
 *
 * Keeping them as variables rather than component props is what lets the
 * preview iframe repaint a button-style change by swapping one CSS rule instead
 * of re-rendering the page.
 */

/** The sentinel that separates repaintable variables from static base rules. */
export const THEME_BLOCK_SENTINEL = '/*__storefront-base__*/';

/**
 * Build the button treatment for a theme's `buttons.style`.
 *
 * **A brand colour is not automatically a legible foreground.** The engine
 * guarantees `--st-on-brand` reads on a brand *fill*, and it lifts `--st-text`
 * and `--st-text-muted` to 4.5:1 on the page — but `--st-brand` itself carries
 * no such promise, because it is a fill colour first. An `outline` or `soft`
 * button paints its label *in* the brand colour on a near-page ground, so it
 * sits outside every guarantee the engine makes: Bloom's pink on its own
 * off-white measured **2.28:1** with the brand used raw.
 *
 * So the two unfilled treatments run the brand through the same
 * `ensureContrast` the engine uses on body text, against every ground that
 * button can actually sit on — the page, a card, and (for `soft`) its own tint
 * in both states. The result is still the merchant's hue, walked along the
 * OKLCh lightness axis only as far as legibility requires, and it is computed
 * here rather than in CSS because `color-mix()` cannot check its own contrast.
 *
 * @param theme - The resolved theme
 * @param tokens - The colours of the ground the buttons sit on
 * @param image - An image behind that ground
 * @returns Declaration lines for the button variables
 */
function buttonVars(
  theme: ResolvedTheme,
  tokens: SurfaceTokens,
  image: PageBackground | null,
): string[] {
  const uppercase = theme.buttons.uppercase;
  const shared = [
    `--stx-btn-case: ${uppercase ? 'uppercase' : 'none'}`,
    `--stx-btn-tracking: ${uppercase ? '0.06em' : '0.01em'}`,
    `--stx-btn-weight: ${uppercase ? '650' : '600'}`,
  ];

  // Every ground an unfilled button can land on. The sunken one matters more
  // than it looks: quick-add sits on the product card's image tile, not on the
  // card, which is why an outline label measured differently in the grid than
  // it did in the hero.
  const { brand, surface, surfaceRaised, surfaceSunken } = tokens;
  const grounds = [surface, surfaceRaised, surfaceSunken];

  switch (theme.buttons.style) {
    case 'outline': {
      // An outline button is transparent, so its ground is whatever band or card
      // it lands on. Both are checked.
      const label = ensureOverImage(brand, grounds, image, CONTRAST_TEXT);
      const edge = ensureOverImage(brand, grounds, image, CONTRAST_UI);
      return [
        ...shared,
        '--stx-btn-bg: transparent',
        `--stx-btn-fg: ${label}`,
        `--stx-btn-border: ${edge}`,
        '--stx-btn-bg-hover: var(--st-brand)',
        '--stx-btn-fg-hover: var(--st-on-brand)',
        '--stx-btn-border-hover: var(--st-brand)',
        '--stx-btn-border-width: 1px',
      ];
    }
    case 'soft': {
      // The tints are computed rather than left to `color-mix()` so their
      // contrast can be measured against the label before either ships.
      const rest = mix(surface, brand, 0.16);
      const hover = mix(surface, brand, 0.28);
      const label = ensureContrast(
        brand,
        [rest, hover, ...grounds.map((ground) => mix(ground, brand, 0.16))],
        CONTRAST_TEXT,
      );
      return [
        ...shared,
        `--stx-btn-bg: ${rest}`,
        `--stx-btn-fg: ${label}`,
        '--stx-btn-border: transparent',
        `--stx-btn-bg-hover: ${hover}`,
        `--stx-btn-fg-hover: ${label}`,
        '--stx-btn-border-hover: transparent',
        '--stx-btn-border-width: 1px',
      ];
    }
    case 'solid':
    default:
      return [
        ...shared,
        '--stx-btn-bg: var(--st-brand)',
        '--stx-btn-fg: var(--st-on-brand)',
        '--stx-btn-border: var(--st-brand)',
        '--stx-btn-bg-hover: var(--st-brand-hover)',
        '--stx-btn-fg-hover: var(--st-on-brand)',
        '--stx-btn-border-hover: var(--st-brand-hover)',
        '--stx-btn-border-width: 1px',
      ];
  }
}

/** Beyond this opacity a tint hides the photograph it is meant to sit on. */
const MAX_TINT_FLOOR = 0.75;

/**
 * Scrim, ink and minimum opacity for text laid over a hero photograph.
 *
 * Two grounds: the neutral shade, and the merchant's brand colour. A mid-tone
 * brand would need to be almost opaque to carry text over a white photo, so it
 * is walked away from its ink until {@link MAX_TINT_FLOOR} is enough. Computed
 * here, not in `Hero.tsx`, so a colour change repaints in the preview.
 *
 * @param theme - The resolved theme
 * @returns Declaration lines for the hero scrim variables
 */
function heroScrimVars(theme: ResolvedTheme): string[] {
  const { brand, onBrand, surfaceRaised, text } = deriveTokens(theme);

  const shade = toHex(deriveShadowTint(theme.brand.surface));
  const shadeInk =
    contrastRatio(surfaceRaised, shade) >= contrastRatio(text, shade) ? surfaceRaised : text;

  let tint = brand;
  const away = contrastRatio(onBrand, '#000000') >= contrastRatio(onBrand, '#ffffff') ? -0.02 : 0.02;
  for (let i = 0; i < 50 && scrimFloor(onBrand, tint) > MAX_TINT_FLOOR; i += 1) {
    tint = adjustLightness(tint, away);
  }

  return [
    `--stx-hero-scrim-ink: ${shadeInk}`,
    `--stx-hero-scrim-floor: ${scrimFloor(shadeInk, shade)}`,
    `--stx-hero-tint: ${tint}`,
    `--stx-hero-tint-ink: ${onBrand}`,
    `--stx-hero-tint-floor: ${scrimFloor(onBrand, tint)}`,
  ];
}

/**
 * Everything that changes with the ground under it, as custom-property declarations.
 *
 * Buttons are declared again here because a `var()` inside a custom property resolves where it is
 * declared: the page's `--stx-btn-bg` would carry the page's brand colour onto every card.
 *
 * @param theme - The resolved theme
 * @param tokens - The ground's colours, from `surfaceTokens`
 * @param image - An image behind that ground
 * @returns Custom property names and values
 */
export function surfaceDeclarations(
  theme: ResolvedTheme,
  tokens: SurfaceTokens,
  image: PageBackground | null = null,
): Record<string, string> {
  const out: Record<string, string> = {
    '--st-surface': tokens.surface,
    '--st-surface-raised': tokens.surfaceRaised,
    '--st-surface-sunken': tokens.surfaceSunken,
    '--st-text': tokens.text,
    '--st-text-muted': tokens.textMuted,
    '--st-border': tokens.border,
    '--st-border-strong': tokens.borderStrong,
    '--st-brand': tokens.brand,
    '--st-brand-hover': tokens.brandHover,
    '--st-brand-active': tokens.brandActive,
    '--st-on-brand': tokens.onBrand,
    '--st-text-on-brand': tokens.onBrand,
    '--st-success': tokens.success,
    '--st-warning': tokens.warning,
    '--st-danger': tokens.danger,
    '--stx-brand-ink': tokens.brandInk,
    '--stx-note-ink': tokens.noteInk ?? tokens.brandInk,
    '--stx-note-ink-large': tokens.noteInkLarge,
    '--stx-hero-tint': tokens.surface,
    '--stx-hero-tint-ink': tokens.text,
    '--stx-hero-tint-floor': String(scrimFloor(tokens.text, tokens.surface)),
  };
  for (const line of buttonVars(theme, tokens, image)) {
    const at = line.indexOf(':');
    out[line.slice(0, at)] = line.slice(at + 1).trim();
  }
  return out;
}

/**
 * Emit one rule per surface.
 *
 * Zero specificity, so a component that styles its own marked element still wins.
 *
 * @param theme - The resolved theme
 * @param scope - The already-escaped storefront selector
 * @returns CSS rules
 */
function surfaceRules(theme: ResolvedTheme, scope: string): string {
  return SURFACE_IDS.flatMap((id) => {
    const tokens = surfaceTokens(theme, id);
    if (!tokens) return [];
    const lines = Object.entries(surfaceDeclarations(theme, tokens)).map(
      ([name, value]) => `${name}: ${value}`,
    );
    return `:where(${scope} [data-surface=${id}]) { ${lines.join('; ')}; color: var(--st-text); }`;
  }).join('\n');
}

/** `background-position` for each focus the merchant can pick. */
export const FOCUS_POSITION: Record<PageBackgroundFocus, string> = {
  center: 'center',
  top: 'center top',
  bottom: 'center bottom',
  left: 'left center',
  right: 'right center',
};

/**
 * Build a CSS `url()` for an image at roughly the width it will be drawn.
 *
 * Goes through the image optimizer, so a phone is not sent the 2400px original. SVGs and local
 * paths with a query string are used as they are, because the optimizer refuses both.
 *
 * @param src - A URL already accepted by `pageBackgroundSrc`
 * @param width - Pixels needed across
 * @returns A quoted `url()`, safe inside a `<style>` element
 */
export function cssImage(src: string, width: number): string {
  const direct = src.startsWith('/') && src.includes('?');
  const { srcSet, src: original } = getImageProps({
    src,
    alt: '',
    width,
    height: width,
    unoptimized: direct || undefined,
  }).props;
  const url = srcSet ? srcSet.split(' ')[0] : original;
  return `url("${url.replace(/["\\<>\s]/g, encodeURIComponent)}")`;
}

/**
 * Emit the rules that put an image behind every page.
 *
 * The image hangs on a pseudo-element rather than the wrapper's own background, for two reasons.
 * `cover` has to fill the window, not a page several screens tall, and `background-attachment:
 * fixed` is ignored by iOS. And a failed download then leaves the page colour, since the veil over
 * the page colour is the page colour.
 *
 * Sits before the sentinel, so the preview adds, changes and removes it live. With no image this
 * emits nothing at all.
 *
 * @param theme - The resolved theme
 * @param scope - The already-escaped storefront selector
 * @returns CSS rules, or an empty string
 */
function pageBackgroundRules(theme: ResolvedTheme, scope: string): string {
  const image = pageBackground(theme);
  const surface = parseHex(theme.brand.surface);
  // No grounds means the veil has to hide the image, so there is nothing to download it for.
  if (!image?.grounds.length || !surface) return '';

  const veil = rgba(surface, image.veil);
  const layers = (url: string): string => pageBackgroundLayers(image, url, veil, rgba(surface, 1));

  const box = {
    cover: 'position: fixed; inset: 0; height: 100lvh;',
    top: 'position: absolute; inset: 0 0 auto; height: min(100%, 120vh);',
    tile: 'position: absolute; inset: 0;',
  }[image.fit];
  const small = image.fit === 'tile' ? image.tileSize * 2 : 1080;

  return [
    `${scope} { position: relative; isolation: isolate; --stx-band-surface: transparent; }`,
    `${scope}::before { content: ""; z-index: -1; pointer-events: none; ${box} background: ${layers(cssImage(image.phoneSrc || image.src, small))}; }`,
    ...(image.fit === 'tile' && !image.phoneSrc
      ? []
      : [`@media (min-width: 768px) { ${scope}::before { background: ${layers(cssImage(image.src, image.fit === 'tile' ? small : 2048))}; } }`]),
    `@media (prefers-contrast: more), (forced-colors: active) { ${scope}::before { display: none; } }`,
  ].join('\n');
}

/**
 * The `background` value for one page background: the veil, then the image under it.
 *
 * @param image - The page background
 * @param url - The image as a CSS `url()`
 * @param veil - The page colour at the veil's opacity
 * @param solid - The page colour, opaque
 * @returns A two-layer `background` value
 */
export function pageBackgroundLayers(
  image: PageBackground,
  url: string,
  veil: string,
  solid: string,
): string {
  if (image.fit === 'tile') {
    return `linear-gradient(${veil}, ${veil}), ${url} center top / ${image.tileSize}px auto repeat`;
  }
  const over =
    image.fit === 'top'
      ? `linear-gradient(${veil} 45%, ${solid})`
      : `linear-gradient(${veil}, ${veil})`;
  return `${over}, ${url} ${FOCUS_POSITION[image.focus]} / cover no-repeat`;
}

/**
 * Emit the renderer's derived custom-property block.
 *
 * @param theme - The resolved theme
 * @param scope - The already-escaped storefront selector
 * @returns A CSS rule scoped to the storefront wrapper
 */
export function rendererVars(theme: ResolvedTheme, scope: string): string {
  const centered = theme.productCard.align === 'center';

  const tokens = deriveTokens(theme);
  const { labelFont = 'body', accentFont = 'body' } = theme.typography;

  const lines = [
    ...buttonVars(theme, tokens, pageBackground(theme)),
    `--stx-brand-ink: ${tokens.brandInk}`,
    // Tape and pins belong to the shop, so they keep its colour on a card with an accent of its own.
    `--stx-shop-brand: ${tokens.brand}`,
    `--stx-note-ink-large: ${tokens.noteInkLarge}`,
    ...(labelFont === 'body' ? [] : [`--stx-font-label: ${fontStack(labelFont)}`]),
    ...(theme.typography.labelCase === 'uppercase' ? ['--stx-label-case: uppercase'] : []),
    ...(accentFont === 'body' ? [] : [`--stx-font-accent: ${fontStack(accentFont)}`]),
    ...(theme.shape.rules && theme.shape.rules !== 'solid'
      ? [`--stx-rule-style: ${theme.shape.rules}`]
      : []),
    // An *opaque* scrim colour for the overlay hero.
    //
    // `--st-overlay` already carries an alpha (0.55 light / 0.72 dark), and the
    // hero also applies the merchant's dimming as `opacity`, so the two
    // multiplied: a scrim asked to be 55% landed at 40% and left white copy at
    // 2.9:1 over a pale product shot. With an opaque tint the merchant's
    // percentage is the only alpha in play and means exactly what it says.
    `--stx-hero-scrim: ${rgba(deriveShadowTint(theme.brand.surface), 1)}`,
    ...heroScrimVars(theme),
    // Average letter width in em, generous for the widest curated heading font.
    // Lets an oversized headline be sized to its longest word without measuring.
    `--stx-heading-advance: ${theme.typography.headingCase === 'uppercase' ? 0.76 : 0.62}`,
    `--stx-card-align: ${centered ? 'center' : 'left'}`,
    `--stx-card-items: ${centered ? 'center' : 'flex-start'}`,
    `--stx-image-fit: ${theme.productCard.imageFit}`,
    // A contain-fit tile needs a ground behind the artwork or it floats.
    `--stx-image-pad: ${theme.productCard.imageFit === 'contain' ? 'var(--st-space-4)' : '0px'}`,
    // Only wide photos leave empty bars in the square gallery. The older ratios keep it, so no shop moves.
    ...(theme.productCard.imageRatio === 'wide'
      ? ['--stx-gallery-ratio: var(--st-ratio-product)']
      : []),
    `--stx-border-visible: ${theme.shape.borderWidth === 0 ? '0px' : 'var(--st-border-width)'}`,
  ];

  const vars = `${scope} {\n${lines.map((line) => `  ${line};`).join('\n')}\n}`;
  return [vars, surfaceRules(theme, scope), pageBackgroundRules(theme, scope)]
    .filter(Boolean)
    .join('\n');
}

/**
 * Data attributes the storefront wrapper carries for decisions CSS cannot make
 * from a variable — a custom property cannot select a rule, only fill a value.
 *
 * @param theme - The resolved theme
 * @returns Attributes to spread onto the storefront wrapper element
 */
export function themeDataAttributes(theme: ResolvedTheme): Record<string, string> {
  return {
    'data-scheme': theme.brand.scheme,
    'data-hover': theme.productCard.hoverEffect,
    'data-card-align': theme.productCard.align,
    'data-image-fit': theme.productCard.imageFit,
    'data-buttons': theme.buttons.style,
    'data-radius': theme.shape.radius,
    'data-density': theme.shape.density,
    'data-header': theme.header.layout,
  };
}
