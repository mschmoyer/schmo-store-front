import { ImageResponse } from 'next/og';
import { NextRequest, NextResponse } from 'next/server';

import { limitByIp } from '@/lib/auth/public-limit';
import { ICON_DRAWS, isIconSize } from '@/lib/storefront-theme/identity';

const HEX = /^[0-9a-f]{6}$/;

/** A shopping bag in a 24-unit square, for names whose first letter the bundled font cannot draw. */
const BAG = 'M6 8h12l1 12H5L6 8Zm3 0V7a3 3 0 0 1 6 0v1';

/**
 * GET /api/shop-icon - a shop's initial on its brand colour, for shops that have not uploaded an icon.
 *
 * Everything it draws is in the URL, so it reads no store, and a shop that changes its colour asks
 * for a different address. That is what makes the year-long cache safe.
 *
 * Drawing is limited per address, because every colour is a new picture. `s-maxage` has the host's
 * cache answer repeats, which then do not count.
 *
 * @param request - Carries `size`, `letter`, `ground` and `ink`
 * @returns A square PNG, or 400 for anything `shopIcons` would not ask for
 */
export async function GET(request: NextRequest): Promise<Response> {
  const query = request.nextUrl.searchParams;
  const size = Number(query.get('size'));
  const letter = query.get('letter') ?? '';
  const ground = query.get('ground') ?? '';
  const ink = query.get('ink') ?? '';

  if (!isIconSize(size) || !/^[A-Z0-9]?$/.test(letter) || !HEX.test(ground) || !HEX.test(ink)) {
    return new NextResponse('Bad request', { status: 400 });
  }

  const limited = await limitByIp(request, 'icon', ICON_DRAWS);
  if (limited) return limited;

  return new ImageResponse(
    (
      <div
        style={{
          display: 'flex',
          width: '100%',
          height: '100%',
          alignItems: 'center',
          justifyContent: 'center',
          background: `#${ground}`,
          color: `#${ink}`,
          fontSize: size * 0.68,
          // The bundled font has one weight, too thin to read at 16px.
          WebkitTextStroke: `${size * 0.055}px #${ink}`,
          // A home screen rounds the corners itself.
          borderRadius: size <= 32 ? size * 0.2 : 0,
        }}
      >
        {letter || (
          <svg width={size * 0.72} height={size * 0.72} viewBox="0 0 24 24" fill="none">
            <path d={BAG} stroke={`#${ink}`} strokeWidth="2.2" strokeLinejoin="round" />
          </svg>
        )}
      </div>
    ),
    { width: size, height: size, headers: { 'Cache-Control': 'public, max-age=31536000, s-maxage=31536000, immutable' } },
  );
}
