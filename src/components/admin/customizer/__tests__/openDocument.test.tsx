import { act, renderHook, waitFor } from '@testing-library/react';
import * as React from 'react';

import { createSection } from '@/lib/storefront-theme';

import { diffDocuments } from '../state/documentDiff';
import { saveDocument } from '../state/documents';
import {
  customizerReducer,
  hasUnpublishedChanges,
  hasUnsavedEdits,
  initialState,
  type CustomizerAction,
} from '../state/reducer';
import type { CustomizerDoc, CustomizerState } from '../state/types';
import { useDraftSaver } from '../state/useDraftSaver';

const section = (heading: string) => ({
  ...createSection('rich-text', '1'),
  settings: { heading },
});

const HOME: CustomizerDoc = { theme: {}, sections: [section('home')], navigation: {} };
const ABOUT: CustomizerDoc = {
  theme: {},
  sections: [section('about')],
  page: { slug: 'about', title: 'About', seo: {} },
};

const play = (state: CustomizerState, ...actions: CustomizerAction[]): CustomizerState =>
  actions.reduce(customizerReducer, state);
const edit = (value: string): CustomizerAction => ({
  type: 'sections/setting',
  id: 'rich-text-1',
  field: 'heading',
  value,
});

/** Every request made, as `METHOD path` with its body. */
let sent: { to: string; body: Record<string, unknown> }[];
let respond: () => Promise<{ ok: boolean; status: number }>;

beforeEach(() => {
  sent = [];
  respond = async () => ({ ok: true, status: 200 });
  global.fetch = (async (path: string, init: RequestInit = {}) => {
    sent.push({ to: `${init.method ?? 'GET'} ${path}`, body: JSON.parse(String(init.body ?? '{}')) });
    const answer = await respond();
    return {
      ...answer,
      json: async () => ({ success: answer.ok, data: { previewToken: 'fresh' }, error: 'No' }),
    };
  }) as unknown as typeof fetch;
});

describe('switching between the home page and a custom page', () => {
  it('starts the new page clean: no history, no selection carried over by a shared section id', () => {
    const editing = play(initialState(HOME, HOME), edit('changed'), {
      type: 'select',
      selection: { kind: 'section', id: 'rich-text-1' },
    });
    const state = play(editing, { type: 'hydrate', doc: ABOUT, published: ABOUT });

    expect(state.present).toEqual(ABOUT);
    expect(state.selection).toEqual({ kind: 'root' });
    expect(play(state, { type: 'undo' }).present).toEqual(ABOUT);
    expect(hasUnsavedEdits(state)).toBe(false);
  });

  it('ignores a late answer about the page that was open before', () => {
    const state = initialState(ABOUT, ABOUT);
    expect(
      play(
        state,
        { type: 'saved', doc: HOME },
        { type: 'published', doc: HOME },
        { type: 'restored', doc: HOME },
      ),
    ).toEqual(state);
  });

  it('sends each half of an edit to its own endpoint', async () => {
    const both = { ...ABOUT, theme: { preset: 'voltage' }, sections: [section('new')] };
    await saveDocument(both, ABOUT);
    expect(sent.map((call) => call.to)).toEqual([
      'PUT /api/admin/pages/about',
      'PUT /api/admin/storefront-theme',
    ]);
    expect(sent[0].body).toEqual({ title: 'About', sections: both.sections, seo: {} });
    // The home page's sections must not be in here, whatever is open.
    expect(sent[1].body).toEqual({ theme: { preset: 'voltage' } });

    sent = [];
    await saveDocument({ ...HOME, sections: [section('new home')] }, HOME);
    expect(sent.map((call) => call.to)).toEqual(['PUT /api/admin/storefront-theme']);
    expect(sent[0].body).not.toHaveProperty('navigation');
  });
});

describe('page actions', () => {
  it('undoes a title change, and reverts to live without touching the theme', () => {
    const renamed = play(
      initialState(ABOUT, ABOUT),
      { type: 'theme/set', path: 'preset', value: 'voltage' },
      { type: 'page/set', patch: { title: 'Our story' } },
      edit('draft words'),
    );
    expect(play(renamed, { type: 'undo' }, { type: 'undo' }).present.page?.title).toBe('About');

    const reverted = play(renamed, { type: 'page/revert' });
    expect(reverted.present).toEqual({ ...ABOUT, theme: { preset: 'voltage' } });
    expect(play(reverted, { type: 'undo' }).present.page?.title).toBe('Our story');
  });

  it('has nothing to revert to when the page is not live', () => {
    const state = initialState(ABOUT, { theme: {}, sections: [] });
    expect(play(state, { type: 'page/revert' })).toBe(state);
    expect(hasUnpublishedChanges(state)).toBe(true);
    expect(diffDocuments(state.published, ABOUT).map((entry) => entry.label)).toEqual([
      'Puts "About" on your shop',
    ]);
  });

  it('counts a restored version as saved, and lets undo bring the draft back', () => {
    const drafting = play(initialState(HOME, HOME), edit('half done'));
    const old = { ...HOME, sections: [section('old')], navigation: { header: [] } };
    const state = play(drafting, { type: 'restored', doc: old });

    expect(hasUnsavedEdits(state)).toBe(false);
    expect(hasUnpublishedChanges(state)).toBe(true);
    expect(diffDocuments(HOME, old).map((entry) => entry.label)).toContain('Menus');
    const undone = play(state, { type: 'undo' });
    expect(undone.present).toEqual(drafting.present);
    expect(hasUnsavedEdits(undone)).toBe(true);
  });

  it('does not call a document changed because the database reordered its keys', () => {
    const a = { ...HOME, theme: { brand: { color: '#111111', text: '#222222' }, preset: 'studio' } };
    const b = { ...HOME, theme: { preset: 'studio', brand: { text: '#222222', color: '#111111' } } };
    expect(hasUnpublishedChanges(initialState(a, b))).toBe(false);
  });
});

describe('useDraftSaver', () => {
  /** The saver wired to the real reducer, as the shell wires it. */
  const useEditor = (doc: CustomizerDoc) => {
    const [state, dispatch] = React.useReducer(customizerReducer, initialState(doc, doc));
    const onSaved = React.useCallback(
      (saved: CustomizerDoc) => dispatch({ type: 'saved', doc: saved }),
      [],
    );
    const saver = useDraftSaver({
      present: state.present,
      saved: state.saved,
      paused: false,
      onSaved,
    });
    return { state, dispatch, ...saver };
  };

  it('saves what was typed during a save, after it, and flush waits for both', async () => {
    let release = (): void => undefined;
    respond = () =>
      new Promise((resolve) => {
        release = () => resolve({ ok: true, status: 200 });
      });
    const { result } = renderHook(() => useEditor(ABOUT));

    act(() => result.current.dispatch(edit('one')));
    act(() => void result.current.flush());
    await waitFor(() => expect(sent).toHaveLength(1));
    act(() => result.current.dispatch(edit('two')));
    respond = async () => ({ ok: true, status: 200 });

    let done: boolean | undefined;
    await act(async () => {
      const flushed = result.current.flush();
      release();
      done = await flushed;
    });
    expect(done).toBe(true);
    expect(sent.map((call) => (call.body.sections as { settings: object }[])[0].settings)).toEqual([
      { heading: 'one' },
      { heading: 'two' },
    ]);
    expect(hasUnsavedEdits(result.current.state)).toBe(false);
  });

  it('says so when a save fails, keeps the edit, and saves it on the next try', async () => {
    respond = async () => ({ ok: false, status: 500 });
    const { result } = renderHook(() => useEditor(HOME));
    act(() => result.current.dispatch(edit('kept')));

    await act(async () => expect(await result.current.flush()).toBe(false));
    expect(result.current.saveState).toBe('error');
    expect(hasUnsavedEdits(result.current.state)).toBe(true);

    respond = async () => ({ ok: true, status: 200 });
    await act(async () => expect(await result.current.flush()).toBe(true));
    expect(hasUnsavedEdits(result.current.state)).toBe(false);
  });

  it('saves a waiting edit when the merchant follows a link out', async () => {
    const { result, unmount } = renderHook(() => useEditor(ABOUT));
    act(() => result.current.dispatch(edit('last words')));
    unmount();
    await waitFor(() => expect(sent.map((call) => call.to)).toEqual(['PUT /api/admin/pages/about']));
  });
});
