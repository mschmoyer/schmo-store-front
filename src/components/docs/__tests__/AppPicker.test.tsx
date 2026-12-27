/** Picking an app and copying its setup, by mouse, by keyboard, and when the browser refuses. */

import * as React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { AppPicker } from '../AppPicker';
import { AskCards } from '../AskCards';
import { assistantSetups, type AssistantId } from '../setup';

const ADDRESS = 'https://rebelshops.com/mcp';
const writeText = jest.fn<(text: string) => Promise<void>>();

function Picker(): React.JSX.Element {
  const [app, setApp] = React.useState<AssistantId>('claude');
  return <AppPicker address={ADDRESS} app={app} onPick={setApp} />;
}

/** Press a button and let the clipboard answer. */
const press = (name: string | RegExp) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

const tab = (name: string) => screen.getByRole('tab', { name });

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  window.getSelection()?.removeAllRanges();
});

afterEach(() => {
  delete (document as { execCommand?: unknown }).execCommand;
});

it('copies the setup of the app that is showing, and says so', async () => {
  render(<Picker />);
  fireEvent.click(tab('Codex'));
  expect(tab('Codex')).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('status')).toBeEmptyDOMElement();

  await press(/Copy command/);
  expect(writeText).toHaveBeenCalledWith(assistantSetups(ADDRESS).find(({ id }) => id === 'codex')!.snippet);
  expect(screen.getByRole('status')).toHaveTextContent('Copied to your clipboard.');
});

it('copies the address as well when it opens Claude', async () => {
  render(<Picker />);
  const link = screen.getByRole('link', { name: /Add to Claude/ });
  expect(link).toHaveAttribute('target', '_blank');
  await act(async () => {
    fireEvent.click(link);
  });
  expect(writeText).toHaveBeenCalledWith(ADDRESS);
});

it('stops saying “Copied” when another app is picked', async () => {
  render(<Picker />);
  await press(/Copy address/);
  fireEvent.click(tab('ChatGPT'));
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
});

it('moves along the tabs with the arrow keys, round the ends', () => {
  render(<Picker />);
  const tabs = screen.getByRole('tablist');
  fireEvent.keyDown(tabs, { key: 'ArrowLeft' });
  expect(tab('Any assistant')).toHaveFocus();
  expect(tab('Any assistant')).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(tabs, { key: 'ArrowRight' });
  expect(tab('Claude')).toHaveFocus();
  fireEvent.keyDown(tabs, { key: 'End' });
  fireEvent.keyDown(tabs, { key: 'Home' });
  expect(tab('Claude')).toHaveFocus();
  // One stop for the Tab key, as a tab list should be.
  expect(screen.getAllByRole('tab').filter((each) => each.tabIndex === 0)).toEqual([tab('Claude')]);
});

it('names the panel after its tab', () => {
  render(<Picker />);
  expect(screen.getByRole('tabpanel', { name: 'Claude' })).toBeInTheDocument();
});

describe('when the browser refuses the clipboard', () => {
  beforeEach(() => {
    writeText.mockRejectedValue(new DOMException('blocked', 'NotAllowedError'));
  });

  it('selects the text and says which keys to press', async () => {
    render(<Picker />);
    await press(/Copy address/);
    expect(window.getSelection()?.toString()).toBe(ADDRESS);
    expect(screen.getByRole('status')).toHaveTextContent(/press Ctrl\+C/);
  });

  it('does the same where there is no clipboard at all, as on a page without HTTPS', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    render(<AskCards questions={['Any new orders?']} />);
    await press(/Any new orders/);
    expect(window.getSelection()?.toString()).toBe('Any new orders?');
    expect(screen.getByRole('status')).toHaveTextContent(/press Ctrl\+C/);
  });

  it('copies the older way when the browser still allows it', async () => {
    const execCommand = jest.fn<(command: string) => boolean>(() => true);
    Object.assign(document, { execCommand });
    render(<Picker />);
    await press(/Copy address/);
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(screen.getByRole('status')).toHaveTextContent('Copied to your clipboard.');
  });
});
