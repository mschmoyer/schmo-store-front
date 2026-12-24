/**
 * Choosing an image the shop already has.
 */

import * as React from 'react';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { controlFor } from '../controls/registry';
import type { LibraryImage } from '../controls/media-client';

const image = (n: number): LibraryImage => ({
  id: `m${n}`,
  url: `/api/media/m${n}`,
  filename: `photo-${n}.png`,
  alt_text: null,
  width: 800,
  height: 600,
});

const reply = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});

const fetchMock = jest.fn<(url: string) => Promise<ReturnType<typeof reply>>>();
const realFetch = global.fetch;
beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterAll(() => {
  global.fetch = realFetch;
});

/** An image field with its library dialog opened. */
function open(value = '') {
  const onChange = jest.fn();
  const field = { id: 'image', label: 'Photo', type: 'image' as const, default: '' };
  const Control = controlFor(field);
  render(
    <MantineProvider>
      <Control field={field} value={value} controlId="photo" onChange={onChange} />
    </MantineProvider>,
  );
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Choose from your images' }));
  return onChange;
}

it('uses the chosen image without uploading anything', async () => {
  fetchMock.mockResolvedValue(reply({ success: true, media: [image(1), image(2)], total: 2 }));
  const onChange = open('/api/media/m1');
  expect(await screen.findByRole('button', { name: /photo-1\.png/ })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByRole('button', { name: /photo-2\.png/ }));
  expect(onChange).toHaveBeenCalledWith('/api/media/m2');
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('pages, without showing an image twice when the pages shifted', async () => {
  fetchMock
    .mockResolvedValueOnce(reply({ media: [image(1), image(2)], total: 3 }))
    .mockResolvedValueOnce(reply({ media: [image(2), image(3)], total: 3 }));
  open();
  fireEvent.click(await screen.findByRole('button', { name: 'Show 1 more' }));
  expect(await screen.findByRole('button', { name: /photo-3\.png/ })).toBeInTheDocument();
  expect(fetchMock.mock.calls[1][0]).toContain('offset=2');
  expect(screen.getAllByRole('button', { name: /photo-2\.png/ })).toHaveLength(1);
});

it('says what to do when there are none', async () => {
  fetchMock.mockResolvedValue(reply({ media: [], total: 0 }));
  open();
  expect(await screen.findByText('No images yet')).toBeInTheDocument();
});

it('explains a failure and tries again', async () => {
  fetchMock
    .mockResolvedValueOnce(reply({ error: 'boom' }, 500))
    .mockResolvedValueOnce(reply({ media: [image(1)], total: 1 }));
  open();
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByRole('button', { name: /photo-1\.png/ })).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
});
