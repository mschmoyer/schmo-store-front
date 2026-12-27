/** The real `next/image` with this app's real settings, so an address the optimizer refuses would show. */
import { render } from '@testing-library/react';
import nextConfig from '../../../../next.config';
import Image, { getImageProps } from '../Image';

const OUTSIDE = 'https://cdn.merchant.test/a.jpg';

it('allows the public optimizer no outside host', () => {
  expect(nextConfig.images?.remotePatterns ?? []).toEqual([]);
  expect(nextConfig.images?.domains ?? []).toEqual([]);
});

it('sends an outside picture straight to the browser and still resizes ours', () => {
  const src = (value: string) =>
    render(<Image src={value} alt="" width={64} height={64} />).container.querySelector('img')!.getAttribute('src');
  expect(src(OUTSIDE)).toBe(OUTSIDE);
  expect(src('/api/media/x?icon=32')).toBe('/api/media/x?icon=32');
  expect(src('/api/media/x')).toContain('/_next/image?url=');
  expect(getImageProps({ src: OUTSIDE, alt: '', width: 64, height: 64 }).props.src).toBe(OUTSIDE);
});
