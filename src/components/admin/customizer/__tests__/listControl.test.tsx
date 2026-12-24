/**
 * The repeatable-list editor.
 *
 * It used to choose between a one-line and a tall box by the length of the text, so typing the 61st
 * character swapped the element and dropped the cursor.
 */

import * as React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { SECTION_LIST, SECTION_REGISTRY, type SettingField } from '@/lib/storefront-theme';

import { controlFor } from '../controls/registry';

type Item = Record<string, unknown>;

const listOf = (type: keyof typeof SECTION_REGISTRY): SettingField =>
  SECTION_REGISTRY[type].settingsSchema.find((field) => field.type === 'list')!;

/** The control over a value it really edits. `latest` is what would be saved. */
function setup(field: SettingField, initial: Item[]) {
  const latest: { items: Item[] } = { items: initial };
  function Harness(): React.ReactElement {
    const [value, setValue] = React.useState<unknown>(initial);
    const Control = controlFor(field);
    return (
      <Control
        field={field}
        value={value}
        controlId="list"
        onChange={(next) => {
          latest.items = next as Item[];
          setValue(next);
        }}
      />
    );
  }
  render(<Harness />);
  return latest;
}

const FAQ = listOf('faq');
const two = [
  { question: 'First?', answer: 'One' },
  { question: 'Second?', answer: 'Two' },
];
const openRow = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

describe('typing in an item', () => {
  it.each(['Question', 'Answer'])('keeps focus and all 200 characters in %s', (label) => {
    const latest = setup(FAQ, [{ question: '', answer: '' }]);
    const box = screen.getByLabelText(label);
    const text = 'The quick brown fox jumps over it. '.repeat(6).slice(0, 200);

    box.focus();
    for (const character of text) {
      // Into whatever has focus, as a keyboard would: a swapped element would leave that the page.
      const target = document.activeElement as HTMLInputElement;
      fireEvent.change(target, { target: { value: target.value + character } });
    }

    expect(screen.getByLabelText(label)).toBe(box);
    expect(box).toHaveFocus();
    expect(latest.items[0][label.toLowerCase()]).toBe(text);
  });

  it('keeps keys the form knows nothing about', () => {
    const latest = setup(FAQ, [{ question: 'A?', answer: 'B', legacyId: 7 }]);
    fireEvent.change(screen.getByLabelText('Question'), { target: { value: 'C?' } });
    expect(latest.items).toEqual([{ question: 'C?', answer: 'B', legacyId: 7 }]);
  });
});

describe('the rows', () => {
  it('are named by what is written in them', () => {
    setup(FAQ, [...two, { question: '', answer: '' }]);
    expect(screen.getByRole('button', { name: 'Question 1: First?' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Question 3: Empty question' })).toBeInTheDocument();
  });

  it('add an open, focused, blank item', () => {
    const latest = setup(FAQ, two);
    fireEvent.click(screen.getByRole('button', { name: 'Add question' }));
    expect(latest.items).toHaveLength(3);
    expect(latest.items[2]).toEqual({ question: '', answer: '' });
    expect(screen.getByLabelText('Question')).toHaveFocus();
  });

  it('move with their open form, and keep focus when the button runs out', () => {
    const latest = setup(FAQ, two);
    openRow(/Question 1/);
    fireEvent.click(screen.getByRole('button', { name: 'Move question 1 down' }));

    expect(latest.items.map((item) => item.question)).toEqual(['Second?', 'First?']);
    expect(screen.getByRole('button', { name: /First\?/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /First\?/ })).toHaveFocus();
    expect(screen.getByRole('status')).toHaveTextContent('Moved to 2 of 2');
  });

  it('remove one and land on its neighbour, then on Add', () => {
    const latest = setup(FAQ, two);
    fireEvent.click(screen.getByRole('button', { name: 'Remove question 1' }));
    expect(latest.items).toEqual([two[1]]);
    expect(screen.getByRole('button', { name: /Second\?/ })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Remove question 1' }));
    expect(screen.getByRole('button', { name: 'Add question' })).toHaveFocus();
  });

  it('stop at the most the section holds', () => {
    setup({ ...FAQ, maxItems: 2 }, two);
    expect(screen.getByRole('button', { name: 'Add question' })).toBeDisabled();
  });
});

describe('item fields', () => {
  it('are the ordinary controls: an upload for an image, help for a link', () => {
    setup(listOf('logo-bar'), [{ image: '', name: 'Acme', href: '' }]);
    expect(screen.getByRole('button', { name: 'Upload image' })).toBeInTheDocument();
    expect(screen.getByText(/A path on your store/)).toBeInTheDocument();
  });

  it('are declared by every list in the registry, with a name for one item', () => {
    for (const { settingsSchema } of SECTION_LIST) {
      for (const field of settingsSchema.filter((entry) => entry.type === 'list')) {
        expect(field.itemFields?.length).toBeGreaterThan(0);
        expect(field.itemName).toBeTruthy();
      }
    }
  });
});

describe('the icon picker', () => {
  it('finds an icon by an everyday word and stores its name', () => {
    const latest = setup(listOf('value-props'), [{ icon: 'IconTruck', title: 'T', body: '' }]);
    openRow(/^Icon/);
    fireEvent.change(screen.getByLabelText('Search icons'), { target: { value: 'dog' } });
    const grid = screen.getByRole('radiogroup');
    fireEvent.click(within(grid).getByRole('radio', { name: 'Paw print' }));
    expect(latest.items[0].icon).toBe('IconPaw');
  });

  it('can be left out where the section allows it', () => {
    const latest = setup(listOf('columns'), [{ icon: 'IconTruck', title: 'T' }]);
    openRow(/^Icon/);
    fireEvent.click(screen.getByRole('radio', { name: 'No icon' }));
    expect(latest.items[0].icon).toBe('');
    expect(screen.queryByRole('radio', { name: 'Paw print' })).toBeInTheDocument();
  });

  it('survives a stored name it does not offer, and says when nothing matches', () => {
    setup(listOf('value-props'), [{ icon: 'IconNoSuchThing', title: 'T', body: '' }]);
    openRow(/^Icon/);
    expect(screen.queryByRole('radio', { checked: true })).toBeNull();
    fireEvent.change(screen.getByLabelText('Search icons'), { target: { value: 'zzz' } });
    expect(screen.getByText(/No icon matches/)).toBeInTheDocument();
  });
});
