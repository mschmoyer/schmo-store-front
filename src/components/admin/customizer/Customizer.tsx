'use client';

/**
 * The storefront customizer shell.
 *
 * Owns the working draft, the autosave loop, the publish lifecycle and the
 * conversation with the preview iframe. Everything below it is presentational.
 *
 * The two timings that make this feel like a design tool rather than a form:
 *
 *  - **the visual push is immediate.** Every keystroke and every slider tick
 *    goes straight to the iframe over `postMessage`, which repaints its custom
 *    property block. No reload, no network, no flash.
 *  - **persistence is debounced.** The draft is written to Postgres a beat
 *    after the merchant stops, so a colour drag is one row write rather than
 *    two hundred.
 *
 * Losing work is treated as the worst possible outcome: the draft autosaves
 * (`state/useDraftSaver`), the status pill always says where things stand, and
 * leaving with a save still in flight prompts.
 *
 * It opens the home page or one custom page at a time (`state/useOpenDocument`);
 * `state/documents` decides which endpoint each half of the document belongs to.
 */

import * as React from 'react';
import { notifications } from '@mantine/notifications';
import { IconAlertCircle, IconCheck } from '@tabler/icons-react';

import { useStoredSetting } from '@/hooks/useStoredSetting';
import { Button, Card, CardBody, EmptyState, Spinner } from '@/components/ui';
import {
  PRESETS,
  previewUrl,
  resolveTheme,
  SECTION_TYPES,
  type Section,
  type SectionType,
} from '@/lib/storefront-theme';

import * as api from './api';
import { CatalogProvider, type Catalog } from './CatalogContext';
import { ConfirmDialog } from './chrome/ConfirmDialog';
import { PublishDialog } from './chrome/PublishDialog';
import pageStyles from './chrome/pages.module.css';
import { PageSwitcher } from './chrome/PageSwitcher';
import { TopBar } from './chrome/TopBar';
import { VersionHistory } from './chrome/VersionHistory';
import { contrastFindings, hasBlockingFinding } from './contrast/findings';
import { PreviewFrame, type ViewportId } from './preview/PreviewFrame';
import { AddSectionPicker } from './rail/AddSectionPicker';
import { Rail, type RailProps } from './rail/Rail';
import { THEME_GROUPS } from './rail/themeSchema';
import { diffDocuments } from './state/documentDiff';
import {
  pageChanged,
  publishDocument,
  themeChanged,
  versionDocument,
  type LoadedDocument,
} from './state/documents';
import {
  canRedo as canRedoOf,
  canUndo as canUndoOf,
  customizerReducer,
  hasUnpublishedChanges,
  initialState,
  canAddSection,
} from './state/reducer';
import type { CustomizerDoc, Selection } from './state/types';
import { serverRendered } from './state/serverRendered';
import { useDraftSaver } from './state/useDraftSaver';
import { useOpenDocument } from './state/useOpenDocument';
import styles from './Customizer.module.css';

const EMPTY_DOC: CustomizerDoc = { theme: {}, sections: [] };

export interface CustomizerProps {
  /**
   * Class exposing the storefront `--st-font-*` variables, produced by
   * `fonts.next` in the server page. Applied only to the font previews; the
   * customizer's own chrome never inherits a merchant token.
   */
  fontScopeClassName?: string;
}

type Dialog =
  | { kind: 'none' }
  | { kind: 'publish' }
  | { kind: 'history' }
  | { kind: 'discard' }
  | { kind: 'reset' }
  | { kind: 'preset'; presetId: string };

/**
 * The two-panel storefront customizer.
 * @param props - {@link CustomizerProps}
 * @returns The customizer, or its loading and error states
 */
export function Customizer({ fontScopeClassName }: CustomizerProps): React.ReactElement {
  const [state, dispatch] = React.useReducer(customizerReducer, initialState(EMPTY_DOC));
  const [meta, setMeta] = React.useState({
    storeId: '',
    storeSlug: '',
    storeName: '',
    defaultTitle: '',
  });
  const [previewToken, setPreviewToken] = React.useState<string | null>(null);
  const [viewport, setViewport] = useStoredSetting<ViewportId>({
    page: 'customizer',
    name: 'viewport',
    fallback: 'desktop',
    allowed: ['desktop', 'tablet', 'mobile'],
  });
  const [publishing, setPublishing] = React.useState(false);
  const [dialog, setDialog] = React.useState<Dialog>({ kind: 'none' });
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [reloadToken, setReloadToken] = React.useState(0);
  const [catalog, setCatalog] = React.useState<Catalog>({
    collections: [],
    products: [],
    loading: true,
    error: null,
  });

  const { present } = state;
  const { page } = present;
  const { storeSlug } = meta;

  const onSaved = React.useCallback((doc: CustomizerDoc, token: string | null): void => {
    if (token) setPreviewToken(token);
    dispatch({ type: 'saved', doc });
  }, []);
  const { saveState, lastSavedAt, flush, markSaved } = useDraftSaver({
    present,
    saved: state.saved,
    paused: previewToken === null,
    onSaved,
  });

  const onLoaded = React.useCallback((loaded: LoadedDocument): void => {
    const { doc, published, previewToken: token, ...shop } = loaded;
    setMeta(shop);
    setPreviewToken(token);
    dispatch({ type: 'hydrate', doc, published });
  }, []);
  const { booting, bootError, opening, goTo } = useOpenDocument(flush, onLoaded);

  // One frame per page: the frame pins its address, so another page needs another frame.
  const previewSrc = previewToken ? previewUrl(storeSlug, previewToken, page?.slug) : null;

  /* ------------------------------------------------------------------ *
   * Catalogue
   * ------------------------------------------------------------------ */

  React.useEffect(() => {
    let cancelled = false;

    void (async () => {
      try {
        const payload = await api.loadCatalog();
        if (cancelled) return;
        setCatalog({ ...payload, loading: false, error: null });
      } catch (error) {
        if (cancelled) return;
        setCatalog({
          collections: [],
          products: [],
          loading: false,
          error: error instanceof Error ? error.message : 'Failed to load the catalogue.',
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  /* ------------------------------------------------------------------ *
   * Derived
   * ------------------------------------------------------------------ */

  const resolved = React.useMemo(() => resolveTheme(present.theme), [present.theme]);
  const findings = React.useMemo(() => contrastFindings(present.theme), [present.theme]);
  const unpublished = hasUnpublishedChanges(state);
  /** A page publishes the shop-wide theme too, but only when there is something in it to publish. */
  const themeGoesLive = themeChanged(present, state.published);
  const blocked = (!page || themeGoesLive) && hasBlockingFinding(findings);
  const savedSections = React.useMemo(
    () =>
      JSON.stringify([
        state.saved.sections,
        state.saved.page?.title,
        state.saved.navigation,
        serverRendered(state.saved.theme),
      ]),
    [state.saved.sections, state.saved.page, state.saved.navigation, state.saved.theme],
  );
  const changes = React.useMemo(
    () => diffDocuments(state.published, present),
    [state.published, present],
  );

  /* ------------------------------------------------------------------ *
   * Editing actions
   * ------------------------------------------------------------------ */

  const onThemeChange = React.useCallback((path: string, value: unknown): void => {
    dispatch({ type: 'theme/set', path, value, at: Date.now() });
  }, []);

  const onSectionSetting = React.useCallback(
    (id: string, fieldId: string, value: unknown, mergeKey?: string): void => {
      dispatch({ type: 'sections/setting', id, field: fieldId, value, mergeKey, at: Date.now() });
    },
    [],
  );

  const onPageChange = React.useCallback<RailProps['onPageChange']>((patch, field): void => {
    dispatch({ type: 'page/set', patch, mergeKey: `page:${field}`, at: Date.now() });
  }, []);

  const onApplyFix = React.useCallback(
    (fix: { path: string; value: string | null }): void => {
      // `null` means "remove this field", which `setIn` does for `undefined`.
      dispatch({
        type: 'theme/set',
        path: fix.path,
        value: fix.value === null ? undefined : fix.value,
      });
    },
    [],
  );

  const onSelect = React.useCallback((selection: Selection): void => {
    dispatch({ type: 'select', selection });
  }, []);

  /** Clicking a section in the preview selects it in the rail. */
  const onPreviewSectionClick = React.useCallback((id: string): void => {
    dispatch({ type: 'tab', tab: 'sections' });
    dispatch({ type: 'select', selection: { kind: 'section', id } });
  }, []);

  /** Jump from a publish-blocking finding to the panel that owns it. */
  const goToFinding = React.useCallback((path: string): void => {
    const group = THEME_GROUPS.find((entry) =>
      entry.fields.some((descriptor) => descriptor.path === path),
    );
    setDialog({ kind: 'none' });
    dispatch({ type: 'tab', tab: 'theme' });
    if (group) dispatch({ type: 'select', selection: { kind: 'theme', group: group.id } });
  }, []);

  /* ------------------------------------------------------------------ *
   * Keyboard shortcuts
   * ------------------------------------------------------------------ */

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() !== 'z' || opening) return;
      const target = event.target as HTMLElement | null;
      // Let a text field keep its own undo stack.
      if (target && /^(INPUT|TEXTAREA)$/.test(target.tagName)) return;
      event.preventDefault();
      dispatch({ type: event.shiftKey ? 'redo' : 'undo' });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [opening]);

  /* ------------------------------------------------------------------ *
   * Lifecycle actions
   * ------------------------------------------------------------------ */

  const onPublish = React.useCallback(
    async (pageOnly = false): Promise<void> => {
      setPublishing(true);
      try {
        // Publishing promotes the saved draft, so everything on screen has to be in it first.
        if (!(await flush())) return;
        const doc = await publishDocument(present, state.published, pageOnly);
        dispatch({ type: 'published', doc });
        markSaved();
        setDialog({ kind: 'none' });
        setReloadToken((n) => n + 1);
        notifications.show({
          color: 'green',
          title: present.page ? `"${present.page.title}" is live` : 'Your storefront is live',
          message: 'Every visitor sees these changes within a minute.',
          icon: <IconCheck size={16} />,
        });
      } catch (error) {
        notifications.show({
          color: 'red',
          title: 'Publish failed',
          message:
            error instanceof Error ? error.message : 'Nothing was changed on your live shop.',
          icon: <IconAlertCircle size={16} />,
        });
      } finally {
        setPublishing(false);
      }
    },
    [flush, markSaved, present, state.published],
  );

  const onRestore = React.useCallback(
    async (id: string): Promise<boolean> => {
      try {
        // An autosave still waiting would otherwise land on top of the restored draft.
        if (!(await flush())) return false;
        const { content } = await api.restoreVersion(id);
        dispatch({ type: 'restored', doc: versionDocument(content, present.theme) });
        markSaved();
        return true;
      } catch (error) {
        notifications.show({
          color: 'red',
          title: 'Could not restore that version',
          message: error instanceof Error ? error.message : 'Your draft is unchanged.',
        });
        return false;
      }
    },
    [flush, markSaved, present.theme],
  );

  const onDiscard = React.useCallback(async (): Promise<void> => {
    if (page) {
      dispatch({ type: 'page/revert' });
      setDialog({ kind: 'none' });
      return;
    }
    setPublishing(true);
    try {
      if (!(await flush())) return;
      const payload = await api.resetDraft();
      const doc: CustomizerDoc = {
        theme: payload.theme ?? {},
        sections: payload.sections ?? [],
        navigation: payload.navigation ?? {},
      };
      dispatch({ type: 'hydrate', doc, published: state.published });
      markSaved();
      setDialog({ kind: 'none' });
      setReloadToken((n) => n + 1);
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Could not discard',
        message: error instanceof Error ? error.message : 'Your draft is unchanged.',
      });
    } finally {
      setPublishing(false);
    }
  }, [flush, markSaved, page, state.published]);

  const onResetToPreset = React.useCallback(async (): Promise<void> => {
    const presetId = typeof present.theme.preset === 'string' ? present.theme.preset : 'studio';
    if (page) {
      // The server's reset replaces the home page's sections, which are not what is open.
      dispatch({ type: 'theme/preset', preset: presetId });
      setDialog({ kind: 'none' });
      return;
    }
    setPublishing(true);
    try {
      if (!(await flush())) return;
      const payload = await api.resetDraft(presetId);
      const doc: CustomizerDoc = {
        theme: payload.theme ?? {},
        sections: payload.sections ?? [],
        navigation: payload.navigation ?? {},
      };
      dispatch({ type: 'hydrate', doc, published: state.published });
      markSaved();
      setDialog({ kind: 'none' });
      setReloadToken((n) => n + 1);
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Could not reset',
        message: error instanceof Error ? error.message : 'Your draft is unchanged.',
      });
    } finally {
      setPublishing(false);
    }
  }, [flush, markSaved, page, present.theme.preset, state.published]);

  /**
   * Switching preset throws theme overrides away, so confirm when there is
   * something to lose and apply straight away when there is not.
   * @param presetId - The chosen preset
   */
  const onChoosePreset = React.useCallback(
    (presetId: string): void => {
      const overridden = Object.keys(present.theme).some(
        (key) => key !== 'preset' && key !== 'version' && key !== 'custom',
      );
      if (!overridden) {
        dispatch({ type: 'theme/preset', preset: presetId });
        return;
      }
      setDialog({ kind: 'preset', presetId });
    },
    [present.theme],
  );

  /* ------------------------------------------------------------------ *
   * Render
   * ------------------------------------------------------------------ */

  if (booting) {
    return (
      <div className={styles.loadingShell}>
        <Spinner size="lg" />
        <span>Opening the customizer…</span>
      </div>
    );
  }

  if (bootError) {
    return (
      <Card className={styles.errorShell}>
        <CardBody>
          <EmptyState
            title="The customizer could not start"
            description={bootError}
            action={
              <Button variant="primary" size="sm" onClick={() => window.location.reload()}>
                Try again
              </Button>
            }
          />
        </CardBody>
      </Card>
    );
  }

  const canAddAnySection = SECTION_TYPES.some((type: SectionType) =>
    canAddSection(present.sections, type),
  );

  /**
   * Whether one more of this section's type may exist.
   * @param section - The section being duplicated
   * @returns True when another copy is allowed
   */
  const canDuplicate = (section: Section): boolean =>
    canAddSection(present.sections, section.type);

  const presetName =
    dialog.kind === 'preset' ? (PRESETS[dialog.presetId]?.name ?? dialog.presetId) : '';

  return (
    <CatalogProvider value={catalog}>
      <div
        className={`${styles.shell} ${opening ? pageStyles.opening : ''}`}
        inert={opening}
        aria-busy={opening}
      >
        <TopBar
          storeName={meta.storeName}
          storeSlug={meta.storeSlug}
          switcher={<PageSwitcher page={page} onOpen={goTo} />}
          page={page && { slug: page.slug, live: Boolean(state.published?.page) }}
          viewport={viewport}
          onViewportChange={setViewport}
          canUndo={canUndoOf(state)}
          canRedo={canRedoOf(state)}
          onUndo={() => dispatch({ type: 'undo' })}
          onRedo={() => dispatch({ type: 'redo' })}
          onDiscard={() => setDialog({ kind: 'discard' })}
          canDiscard={
            page
              ? Boolean(state.published?.page) && pageChanged(present, state.published)
              : unpublished
          }
          onOpenHistory={() => setDialog({ kind: 'history' })}
          onPublish={() => setDialog({ kind: 'publish' })}
          onReloadPreview={() => setReloadToken((n) => n + 1)}
          saveState={saveState}
          lastSavedAt={lastSavedAt}
          unpublished={unpublished}
          publishing={publishing}
        />

        <div className={styles.body}>
          <Rail
            tab={state.tab}
            onTabChange={(tab) => dispatch({ type: 'tab', tab })}
            selection={state.selection}
            onSelect={onSelect}
            page={page}
            onPageChange={onPageChange}
            sections={present.sections}
            theme={present.theme}
            resolved={resolved as unknown as Record<string, unknown>}
            storeId={meta.storeId}
            storeName={meta.storeName}
            defaultTitle={meta.defaultTitle}
            onThemeChange={onThemeChange}
            onSectionSetting={onSectionSetting}
            onReorder={(ids) => dispatch({ type: 'sections/reorder', ids })}
            onMove={(from, to) => dispatch({ type: 'sections/move', from, to })}
            onToggleSection={(id) => dispatch({ type: 'sections/toggle', id })}
            onDuplicateSection={(id) => dispatch({ type: 'sections/duplicate', id })}
            onRemoveSection={(id) => dispatch({ type: 'sections/remove', id })}
            onAddSection={() => setPickerOpen(true)}
            onChoosePreset={onChoosePreset}
            onResetToPreset={() => setDialog({ kind: 'reset' })}
            canAddAnySection={canAddAnySection}
            canDuplicate={canDuplicate}
            findings={findings}
            onApplyFix={onApplyFix}
            fontScopeClassName={fontScopeClassName}
            onReloadPreview={() => setReloadToken((n) => n + 1)}
          />

          {previewSrc ? (
            <PreviewFrame
              key={page?.slug ?? ''}
              src={previewSrc}
              viewport={viewport}
              theme={present.theme}
              sections={present.sections}
              savedSections={savedSections}
              onSectionClick={onPreviewSectionClick}
              reloadToken={reloadToken}
            />
          ) : (
            <div className={styles.canvas} />
          )}
        </div>
      </div>

      <AddSectionPicker
        opened={pickerOpen}
        onClose={() => setPickerOpen(false)}
        sections={present.sections}
        onAdd={(sectionType) => dispatch({ type: 'sections/add', sectionType })}
      />

      <PublishDialog
        opened={dialog.kind === 'publish'}
        onClose={() => setDialog({ kind: 'none' })}
        onConfirm={() => void onPublish()}
        publishing={publishing}
        changes={changes}
        pageTitle={page?.title}
        note={
          page && themeGoesLive
            ? 'Your theme has unpublished changes. They apply to every page of your shop and go live too. Unpublished changes to your home page and menus stay in the draft.'
            : undefined
        }
        blocking={blocked ? findings.filter((f) => f.level === 'fail') : []}
        warnings={
          !page || themeGoesLive ? findings.filter((finding) => finding.level === 'warn') : []
        }
        onGoToFinding={goToFinding}
      />

      <VersionHistory
        opened={dialog.kind === 'history'}
        onClose={() => setDialog({ kind: 'none' })}
        page={page}
        onRestore={onRestore}
        // A restored page goes live alone. A restored theme still has to pass the readability check.
        onPublish={() =>
          !page && blocked ? setDialog({ kind: 'publish' }) : void onPublish(page !== undefined)
        }
        publishing={publishing}
        themeStays={page !== undefined && themeGoesLive}
      />

      <ConfirmDialog
        opened={dialog.kind === 'discard'}
        title={page ? `Discard changes to "${page.title}"?` : 'Discard your draft?'}
        description="Your live storefront is not affected either way."
        destructive
        busy={publishing}
        confirmLabel="Discard the draft"
        body={
          page ? (
            <p>
              This page goes back to its live version. Your theme is shared by the whole shop, so
              changes to it stay in the draft. You can undo this until you leave the page.
            </p>
          ) : (
            <p>
              This throws away every unpublished change and puts the draft back to exactly what
              your live storefront serves right now, menus included. It cannot be undone.
            </p>
          )
        }
        onCancel={() => setDialog({ kind: 'none' })}
        onConfirm={() => void onDiscard()}
      />

      <ConfirmDialog
        opened={dialog.kind === 'reset'}
        title="Reset to the preset?"
        description="Your live storefront is not affected until you publish."
        destructive
        busy={publishing}
        confirmLabel="Reset the draft"
        body={
          page ? (
            <p>
              Your theme settings go back to the way this preset ships, on every page. No
              page&rsquo;s sections change.
            </p>
          ) : (
            <p>
              Your theme settings <strong>and every section</strong> go back to the way this preset
              ships. Any copy you have written in a section will be replaced.
            </p>
          )
        }
        onCancel={() => setDialog({ kind: 'none' })}
        onConfirm={() => void onResetToPreset()}
      />

      <ConfirmDialog
        opened={dialog.kind === 'preset'}
        title={`Switch to ${presetName}?`}
        confirmLabel={`Use ${presetName}`}
        destructive
        body={
          <p>
            {presetName} replaces the colour, type, shape and layout choices you have made. Your
            sections and their copy stay exactly as they are, and so does your custom CSS.
          </p>
        }
        onCancel={() => setDialog({ kind: 'none' })}
        onConfirm={() => {
          if (dialog.kind === 'preset') {
            dispatch({ type: 'theme/preset', preset: dialog.presetId });
          }
          setDialog({ kind: 'none' });
        }}
      />
    </CatalogProvider>
  );
}
