'use client';

import * as React from 'react';
import type { PresetThumbnail as PresetThumbnailData } from '@/lib/storefront-theme/types';

export interface PresetThumbnailProps {
  thumbnail: PresetThumbnailData;
  /** Preset name, used only for the accessible description. */
  name: string;
}

/**
 * A miniature of the storefront a preset produces.
 *
 * Drawn from the preset's own `thumbnail` block — its real ground, surface,
 * brand colour, corner radius, header layout, button treatment and product-card
 * ratio — so the previews differ structurally, not just in hue. That block
 * is derived from the preset's actual theme in `presets.ts`, which means this
 * cannot drift away from what the merchant gets.
 *
 * @param props - {@link PresetThumbnailProps}
 * @returns An inline SVG preview
 */
export default function PresetThumbnail({
  thumbnail,
  name,
}: PresetThumbnailProps): React.ReactElement {
  const r = Math.min(thumbnail.radiusPx, 8);
  const centered = thumbnail.headerLayout === 'logo-center';
  const navBelow = thumbnail.headerLayout === 'logo-left-nav-below';
  const headerHeight = navBelow ? 22 : 15;

  // Card image proportions follow the preset's real product-card ratio.
  const cardImageHeight =
    thumbnail.imageRatio === 'portrait' ? 34 : thumbnail.imageRatio === 'landscape' ? 18 : 26;

  const cardTop = headerHeight + 20;
  const cardWidth = 34;
  const gap = 5;
  const startX = 8;

  const taped = thumbnail.cardDecoration === 'tape';
  const ticket = thumbnail.cardStyle === 'ticket';
  const mat = thumbnail.mat ? 4 : 0;

  const buttonFill = thumbnail.buttonStyle === 'outline' ? 'none' : thumbnail.brand;
  const buttonOpacity = thumbnail.buttonStyle === 'soft' ? 0.22 : 1;
  const buttonStroke = thumbnail.buttonStyle === 'outline' ? thumbnail.brand : 'none';

  return (
    // Sized entirely by the wrapper's `aspect-ratio`. An SVG with
    // `height="auto"` is an invalid presentation attribute and Chrome stretches
    // it to the button's content box, which pushed the preset's name out of the
    // card — caught in the 1440px screenshot review.
    <svg
      viewBox="0 0 124 96"
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={`${name} preview`}
      style={{ display: 'block' }}
    >
      <rect width="124" height="96" fill={thumbnail.background} />

      {/* Header */}
      <rect width="124" height={headerHeight} fill={thumbnail.header ?? thumbnail.surface} />
      <line
        x1="0"
        y1={headerHeight}
        x2="124"
        y2={headerHeight}
        stroke={thumbnail.border}
        strokeWidth="1"
      />
      <rect
        x={centered ? 50 : 8}
        y="5"
        width="24"
        height="5"
        rx={Math.min(r, 2.5)}
        fill={thumbnail.brand}
      />
      {navBelow ? (
        <>
          <rect x="8" y="15" width="14" height="3" rx="1.5" fill={thumbnail.textMuted} opacity="0.6" />
          <rect x="26" y="15" width="12" height="3" rx="1.5" fill={thumbnail.textMuted} opacity="0.6" />
          <rect x="42" y="15" width="16" height="3" rx="1.5" fill={thumbnail.textMuted} opacity="0.6" />
        </>
      ) : (
        <>
          <rect
            x={centered ? 12 : 86}
            y="6"
            width="12"
            height="3"
            rx="1.5"
            fill={thumbnail.textMuted}
            opacity="0.6"
          />
          <rect
            x={centered ? 100 : 102}
            y="6"
            width="14"
            height="3"
            rx="1.5"
            fill={thumbnail.textMuted}
            opacity="0.6"
          />
        </>
      )}

      {/* Hero line + button */}
      <rect
        x={centered ? 26 : 8}
        y={headerHeight + 7}
        width={centered ? 72 : 62}
        height="6"
        rx={Math.min(r, 2)}
        fill={thumbnail.text}
        opacity={thumbnail.headingCase === 'uppercase' ? 0.92 : 0.82}
      />
      <rect
        x={centered ? 86 : 76}
        y={headerHeight + 6}
        width="30"
        height="8"
        rx={Math.min(r, 4)}
        fill={buttonFill}
        fillOpacity={buttonOpacity}
        stroke={buttonStroke}
        strokeWidth={buttonStroke === 'none' ? 0 : 1}
      />

      {/* Product cards */}
      {[0, 1, 2].map((index) => {
        const x = startX + index * (cardWidth + gap);
        return (
          <g
            key={index}
            transform={taped ? `rotate(${[-2, 1.5, -1][index]} ${x + cardWidth / 2} ${cardTop + 20})` : undefined}
          >
            <rect
              x={x}
              y={cardTop}
              width={cardWidth}
              height={cardImageHeight + 16}
              rx={r}
              fill={thumbnail.surface}
              stroke={thumbnail.border}
              strokeWidth="1"
            />
            <rect
              x={x + 3 + mat}
              y={cardTop + 3 + mat}
              width={cardWidth - 6 - mat * 2}
              height={cardImageHeight - mat * 2}
              rx={Math.max(r - 2, 0)}
              fill={thumbnail.brand}
              opacity={thumbnail.imageRatio === 'landscape' ? 0.18 : 0.34}
            />
            <rect
              x={x + 3}
              y={cardTop + cardImageHeight + 6}
              width={cardWidth - 12}
              height="3"
              rx="1.5"
              fill={thumbnail.cardText ?? thumbnail.text}
              opacity="0.7"
            />
            <rect
              x={x + 3}
              y={cardTop + cardImageHeight + 11}
              width="12"
              height="3"
              rx="1.5"
              fill={thumbnail.cardBrand ?? thumbnail.brand}
            />
            {mat ? (
              <rect
                x={x + 3}
                y={cardTop + 3}
                width={cardWidth - 6}
                height={cardImageHeight}
                fill="none"
                stroke={thumbnail.text}
                strokeWidth="0.6"
              />
            ) : null}
            {taped ? (
              <rect x={x + 11} y={cardTop - 2} width="12" height="4" fill={thumbnail.brand} opacity="0.85" />
            ) : null}
            {ticket
              ? [x, x + cardWidth].map((edge) => (
                  <circle key={edge} cx={edge} cy={cardTop + cardImageHeight + 4.5} r="2" fill={thumbnail.background} />
                ))
              : null}
          </g>
        );
      })}
    </svg>
  );
}
