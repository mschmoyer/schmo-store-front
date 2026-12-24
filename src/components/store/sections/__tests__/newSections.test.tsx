/** The gallery, video, columns and comparison sections, and the logo bar's moving row. */
import { fireEvent, render, screen, within } from '@testing-library/react';

import { createSection, resolveTheme, type SectionType } from '@/lib/storefront-theme';

import { Columns } from '../Columns';
import { Comparison } from '../Comparison';
import { Gallery } from '../Gallery';
import { LogoBar } from '../LogoBar';
import { Testimonials } from '../Testimonials';
import { Video } from '../Video';
import type { SectionComponent, SectionContext } from '../types';

const ctx = {
  store: { id: 's1', storeSlug: 'shop', storeName: 'A Shop' },
  theme: resolveTheme({}),
  categories: [],
  isPreview: false,
} as unknown as SectionContext;
const preview = { ...ctx, isPreview: true };

function draw(
  Component: SectionComponent,
  type: SectionType,
  settings: Record<string, unknown> = {},
  context: SectionContext = ctx,
) {
  return render(<>{Component({ section: createSection(type, 'x', settings), ctx: context })}</>)
    .container;
}

describe('a section just added', () => {
  it.each([
    ['gallery', Gallery, 'Add a picture'],
    ['video', Video, 'Paste a YouTube, Vimeo or video file link'],
  ] as const)('%s draws nothing live and a placeholder in the preview', (type, Component, label) => {
    expect(draw(Component, type).innerHTML).toBe('');
    expect(draw(Component, type, {}, preview).textContent).toContain(label);
  });

  it.each([
    ['columns', Columns],
    ['comparison', Comparison],
  ] as const)('%s shows prompts, with no broken image', (type, Component) => {
    const root = draw(Component, type);
    expect(root.textContent).toMatch(/\[/);
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).not.toContain('Add a picture');
  });
});

describe('gallery', () => {
  const images = [
    { image: '/a.jpg', alt: 'A blue mug', caption: 'Mugs', href: '/products' },
    { image: 'javascript:alert(1)', alt: 'Bad' },
    { image: '/b.jpg', href: 'javascript:alert(1)' },
  ];

  it('draws the safe pictures with their descriptions, captions and links', () => {
    const root = draw(Gallery, 'gallery', { images });
    expect(root.querySelectorAll('img')).toHaveLength(2);
    expect(screen.getByAltText('A blue mug').closest('a')).toHaveAttribute('href', '/store/shop/products');
    expect(root.querySelector('figcaption')).toHaveTextContent('Mugs');
    // A hostile link falls back to the catalogue, and still has a name.
    expect(screen.getByRole('link', { name: 'Image 2' })).toHaveAttribute('href', '/store/shop/products');
  });

  it('makes the strip a region the keyboard can reach', () => {
    draw(Gallery, 'gallery', { images, layout: 'strip', heading: 'Looks' });
    expect(screen.getByRole('region', { name: 'Looks' })).toHaveAttribute('tabindex', '0');
  });
});

describe('video', () => {
  it('asks before loading anything from the provider', () => {
    const root = draw(Video, 'video', { videoUrl: 'https://youtu.be/dQw4w9WgXcQ', caption: 'The tour' });
    expect(root.querySelector('iframe')).toBeNull();
    expect(root.innerHTML).not.toMatch(/youtube|ytimg/);

    fireEvent.click(screen.getByRole('button', { name: 'Play on YouTube: The tour' }));
    const frame = root.querySelector('iframe')!;
    expect(frame.src).toContain('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(frame.title).toBe('The tour');
    expect(frame.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
  });

  it('plays a file with controls, and never by itself', () => {
    const video = draw(Video, 'video', { videoUrl: 'https://cdn.example.com/a.webm' }).querySelector('video')!;
    expect(video).toHaveAttribute('controls');
    expect(video).toHaveAttribute('preload', 'none');
    expect(video).not.toHaveAttribute('autoplay');
    expect(video.querySelector('source')).toHaveAttribute('type', 'video/webm');
  });

  it('draws nothing for a link it cannot play', () => {
    expect(draw(Video, 'video', { videoUrl: 'https://evil.example/embed/x' }).innerHTML).toBe('');
  });
});

describe('columns', () => {
  it('draws each part a column has, and skips an empty one', () => {
    const root = draw(Columns, 'columns', {
      items: [
        { image: '/a.jpg', alt: 'Bench', icon: 'IconTruck', title: 'One', body: 'Words', linkLabel: 'More', href: '/pages/more' },
        { icon: 'IconTruck' },
        { title: 'Two', icon: 'constructor' },
      ],
    });
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(2);
    expect(screen.getByAltText('Bench')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'More' })).toHaveAttribute('href', '/store/shop/pages/more');
    expect(root.querySelectorAll('svg')).toHaveLength(2); // the truck and the link's arrow
  });
});

describe('comparison', () => {
  const settings = {
    heading: 'Which one',
    caption: 'Two bags',
    columns: [{ name: 'Small' }, { name: 'Large', highlight: true }],
    rows: [
      { label: 'Laptop sleeve', cell1: 'No', cell2: 'yes' },
      { label: 'Volume', cell1: '12 L' },
      { label: '', cell1: 'orphan' },
    ],
  };

  it('is a table with a caption and both kinds of header', () => {
    draw(Comparison, 'comparison', settings);
    const table = screen.getByRole('table', { name: 'Two bags' });
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Feature', 'Small', 'Large']);
    expect(within(table).getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual(['Laptop sleeve', 'Volume']);
    expect(within(table).getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['No', 'Yes', '12 L', 'Not listed']);
    expect(screen.getByRole('region', { name: 'Two bags' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('columnheader', { name: 'Large' }).dataset.surface).toBe('brand');
  });

  it('draws nothing without a column and a row', () => {
    expect(draw(Comparison, 'comparison', { ...settings, columns: [] }).innerHTML).toBe('');
    expect(draw(Comparison, 'comparison', { ...settings, rows: [] }).innerHTML).toBe('');
  });
});

describe('testimonials', () => {
  const sample = { quote: 'Arrived next morning, exactly as described.', author: 'Dana R.', rating: 5 };
  const real = { quote: 'The hinge finally stopped squeaking.', author: 'A customer', rating: 4 };

  it('never draws a review we made up, live or in the preview', () => {
    for (const context of [ctx, preview]) {
      const root = draw(Testimonials, 'testimonials', { items: [sample, real] }, context);
      expect(root.querySelectorAll('figure')).toHaveLength(1);
      expect(root.textContent).toContain(real.quote);
      expect(draw(Testimonials, 'testimonials', { items: [sample] }, context).innerHTML).toBe('');
    }
  });

  it('puts the first real one forward when only one is shown', () => {
    const root = draw(Testimonials, 'testimonials', { items: [sample, real], layout: 'single' });
    expect(root.textContent).toContain(real.quote);
  });
});

describe('logo bar', () => {
  const logos = [{ name: 'Acme', href: '/pages/acme' }, { name: 'Globex' }];

  it('stays still unless asked to scroll', () => {
    expect(draw(LogoBar, 'logo-bar', { logos }).querySelector('[inert]')).toBeNull();
  });

  it('repeats the row, out of reach of keyboard and screen reader', () => {
    const root = draw(LogoBar, 'logo-bar', { logos, scroll: true });
    expect(screen.getAllByRole('link', { name: 'Acme' })).toHaveLength(1);
    const copy = root.querySelector('[inert]')!;
    expect(copy).toHaveAttribute('aria-hidden', 'true');
    expect(copy.textContent).toBe('AcmeGlobex');
  });
});
