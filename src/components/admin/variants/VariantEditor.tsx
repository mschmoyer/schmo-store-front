'use client';

/**
 * A product's options and variants.
 *
 * It saves on its own, apart from the product form: the two write different things, and a save here
 * can be refused for reasons (someone else saved, a shopper is paying) that need an answer before
 * anything is written. Nothing the merchant typed is thrown away unless they say so.
 */

import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Loader, Modal, Stack, Table, Text, Title } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { IconAlertTriangle, IconDeviceFloppy, IconInfoCircle, IconPlus } from '@tabler/icons-react';

import { saveVariantsSchema, type SaveVariantsBody } from '@/lib/catalog/variant-schema';
import type { ProductVariants, RemovedVariant } from '@/lib/catalog/variants.db';

import {
  editorReducer,
  fromServer,
  missingCount,
  rowTitle,
  toPayload,
  type EditorState,
} from './editorState';
import type { ProductImage } from './ImagePickerModal';
import { sortIssues, takenSkuIssues, type RowIssue, type SaveIssue } from './issues';
import { OptionsPanel } from './OptionsPanel';
import { PhoneOptions } from './PhoneOptions';
import { useIsPhone } from './useIsPhone';
import { useUnsavedChangesWarning } from './useUnsavedChangesWarning';
import { VariantGrid } from './VariantGrid';
import styles from './variants.module.css';

/** Props for {@link VariantEditor}. */
export interface VariantEditorProps {
  productId: string;
  images: readonly ProductImage[];
  /** Changes when the product is saved elsewhere; a clean editor then reads it again. */
  revision?: string;
  /** Called after a successful save. */
  onSaved?: (data: ProductVariants) => void;
  /** Told when unsaved changes appear or go, for a page that may have this editor out of sight. */
  onDirtyChange?: (dirty: boolean) => void;
}

interface SaveResponse {
  success?: boolean;
  data?: ProductVariants;
  error?: string;
  code?: 'STALE' | 'CONFIRM_REMOVAL' | 'IN_CHECKOUT' | 'SKU_TAKEN';
  removed?: RemovedVariant[];
  issues?: SaveIssue[];
}

const EMPTY: EditorState = {
  version: '',
  options: [],
  rows: [],
  removed: [],
  nextKey: 1,
  problem: null,
};

const NO_ISSUES: ReadonlyMap<string, RowIssue[]> = new Map();

/**
 * The variant editor.
 *
 * @param props - {@link VariantEditorProps}
 * @returns The card.
 */
export default function VariantEditor({
  productId,
  images,
  revision,
  onSaved,
  onDirtyChange,
}: VariantEditorProps): React.ReactElement {
  const [state, dispatch] = useReducer(editorReducer, EMPTY);
  const [saved, setSaved] = useState<ProductVariants | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [general, setGeneral] = useState<string[]>([]);
  const [rowIssues, setRowIssues] = useState<ReadonlyMap<string, RowIssue[]>>(NO_ISSUES);
  const [stale, setStale] = useState(false);
  /** The last save was turned away for what was in it. */
  const [refused, setRefused] = useState(false);
  const [reveal, setReveal] = useState<{ key: string } | null>(null);
  const phone = useIsPhone();
  const [removal, setRemoval] = useState<{ body: SaveVariantsBody; removed: RemovedVariant[] } | null>(
    null
  );

  const baseline = useMemo(
    () => (saved ? JSON.stringify(toPayload(fromServer(saved))) : ''),
    [saved]
  );
  const dirty = useMemo(
    () => !!saved && JSON.stringify(toPayload(state)) !== baseline,
    [saved, state, baseline]
  );
  const originals = useMemo(
    () =>
      new Map(
        saved ? fromServer(saved).rows.map((row) => [row.id as string, JSON.stringify(row)]) : []
      ),
    [saved]
  );
  useUnsavedChangesWarning(dirty, 'You have unsaved variant changes. Leave without saving?');

  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const dirtyRef = useRef(dirty);
  const savedRef = useRef(saved);
  useEffect(() => {
    dirtyRef.current = dirty;
    savedRef.current = saved;
  }, [dirty, saved]);

  const clearMessages = useCallback(() => {
    setError(null);
    setGeneral([]);
    setRowIssues(NO_ISSUES);
    setStale(false);
    setRefused(false);
    setReveal(null);
  }, []);

  const refuseSave = useCallback(
    (rows: ReadonlyMap<string, RowIssue[]>, messages: string[]) => {
      setRefused(true);
      setRowIssues(rows);
      setGeneral(messages);
      const first = state.rows.find((row) => rows.has(row.key));
      if (first) setReveal({ key: first.key });
    },
    [state.rows]
  );

  const accept = useCallback(
    (data: ProductVariants) => {
      setSaved(data);
      dispatch({ type: 'load', data });
      clearMessages();
    },
    [clearMessages]
  );

  const load = useCallback(
    async (keepEdits: boolean) => {
      try {
        const response = await fetch(`/api/admin/products/${productId}/variants`);
        const result = (await response.json()) as SaveResponse;
        if (!response.ok || !result.data) throw new Error(result.error ?? 'Could not load variants');
        setLoadError(null);
        // Edits made while this was in flight win, and an unchanged answer changes nothing.
        if (
          keepEdits &&
          (dirtyRef.current || JSON.stringify(result.data) === JSON.stringify(savedRef.current))
        ) {
          return;
        }
        accept(result.data);
      } catch (caught) {
        setLoadError(caught instanceof Error ? caught.message : 'Could not load variants');
      }
    },
    [productId, accept]
  );

  const loadedRevision = useRef<string | undefined>(undefined);
  const hasLoaded = useRef(false);
  useEffect(() => {
    if (hasLoaded.current && loadedRevision.current === revision) return;
    hasLoaded.current = true;
    loadedRevision.current = revision;
    if (!dirtyRef.current) void load(true);
  }, [revision, load]);

  const send = useCallback(
    async (body: SaveVariantsBody) => {
      setSaving(true);
      clearMessages();
      try {
        const response = await fetch(`/api/admin/products/${productId}/variants`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const result = (await response.json()) as SaveResponse;
        if (response.ok && result.success && result.data) {
          accept(result.data);
          notifications.show({ title: 'Saved', message: 'Variants saved', color: 'green' });
          onSaved?.(result.data);
          return;
        }
        const message = result.error ?? `Could not save (${response.status})`;
        if (result.code === 'CONFIRM_REMOVAL') {
          setRemoval({ body, removed: result.removed ?? [] });
          return;
        }
        if (result.issues) {
          const sorted = sortIssues(result.issues, state.rows, state.options);
          refuseSave(sorted.rows, sorted.general);
          return;
        }
        if (result.code === 'SKU_TAKEN') {
          const taken = takenSkuIssues(message, state.rows);
          if (taken.size > 0) {
            refuseSave(taken, [message]);
            return;
          }
        }
        setError(message);
        if (result.code === 'STALE') setStale(true);
      } catch {
        setError('Could not reach the server. Your changes are still here; try saving again.');
      } finally {
        setSaving(false);
      }
    },
    [productId, state, accept, clearMessages, refuseSave, onSaved]
  );

  const save = (): void => {
    const body = toPayload(state);
    const parsed = saveVariantsSchema.safeParse(body);
    if (parsed.success) {
      void send(body);
      return;
    }
    clearMessages();
    const sorted = sortIssues(
      parsed.error.issues.map(({ path, message }) => ({ path: path as (string | number)[], message })),
      state.rows,
      state.options
    );
    refuseSave(sorted.rows, sorted.general);
  };

  const edited = useCallback((keys: readonly string[]) => {
    setRowIssues((before) => {
      if (!keys.some((key) => before.has(key))) return before;
      const next = new Map(before);
      keys.forEach((key) => next.delete(key));
      return next;
    });
  }, []);

  if (!saved) {
    return (
      <Card withBorder p="md">
        {loadError ? (
          <Alert color="red" icon={<IconAlertTriangle size={16} />} title="Variants did not load">
            {loadError}
            <Button mt="xs" size="xs" variant="light" onClick={() => void load(false)}>
              Try again
            </Button>
          </Alert>
        ) : (
          <Group>
            <Loader size="sm" />
            <Text size="sm">Loading variants</Text>
          </Group>
        )}
      </Card>
    );
  }

  const addingFirst = saved.options.length === 0 && state.options.length > 0;
  const removingAll = saved.options.length > 0 && state.options.length === 0;
  const kept = new Set(state.rows.flatMap((row) => (row.id ? [row.id] : [])));
  const goingAway = saved.variants.filter((variant) => !kept.has(variant.id)).length;
  const missing = missingCount(state);
  const original = state.rows.find((row) => row.id === saved.variants[0]?.id);

  // With no options there is no list to mark, so a row's problems are said with the rest.
  const listed = state.options.length > 0;
  const marked = listed ? state.rows.filter((row) => rowIssues.has(row.key)).length : 0;
  const messages = listed
    ? general
    : [...general, ...[...rowIssues.values()].flat().map((issue) => issue.message)];
  const headline = !refused
    ? error
    : marked > 0
      ? `Nothing was saved. ${marked.toLocaleString('en-US')} variant${marked === 1 ? ' needs' : 's need'} fixing, marked above.`
      : messages.length > 0
        ? 'Nothing was saved.'
        : 'Nothing was saved. Save again to try your changes.';
  const panel = <OptionsPanel options={state.options} dispatch={dispatch} />;

  return (
    <Card
      withBorder
      p="md"
      component="section"
      aria-label="Options and variants"
      className={styles.card}
    >
      <Stack gap="md">
        <Group justify="space-between">
          <Title order={2} size="h4">
            Options and variants
          </Title>
          {dirty && <Badge color="orange">Unsaved variant changes</Badge>}
        </Group>

        <fieldset className={styles.fieldset} disabled={saving}>
          <Stack gap="md">
            {state.options.length === 0 && !removingAll && (
              <Text size="sm" c="dimmed">
                Add an option such as Size or Color to sell this product in more than one version.
                Its current SKU, price and stock become the first variant.
              </Text>
            )}

            {phone ? (
              <PhoneOptions options={state.options} problems={general}>
                {panel}
              </PhoneOptions>
            ) : (
              panel
            )}

            {state.problem && (
              <Alert color="yellow" icon={<IconAlertTriangle size={16} />} role="alert">
                {state.problem}
              </Alert>
            )}

            {addingFirst && original && (
              <Alert color="ink" icon={<IconInfoCircle size={16} />}>
                This product&apos;s existing variant is now {rowTitle(state.options, original)}. It
                keeps its history and its {original.onHand} units in stock. New variants start at 0.
                Price or SKU edits not yet saved in the product form are not carried over, and saving
                that form now means reloading here.
              </Alert>
            )}
            {removingAll && (
              <Alert color="ink" icon={<IconInfoCircle size={16} />}>
                Saving with no options keeps one variant ({state.rows[0]?.sku}), and its SKU, price
                and stock are edited in the product form again.
              </Alert>
            )}
            {goingAway > 0 && (
              <Text size="sm" c="orange">
                Saving removes {goingAway} saved variant{goingAway === 1 ? '' : 's'}. You will be
                shown which before anything is deleted.
              </Text>
            )}

            {missing > 0 && (
              <Group gap="xs">
                <Text size="sm">
                  {missing.toLocaleString('en-US')} combination{missing === 1 ? ' is' : 's are'} not
                  sold.
                </Text>
                <Button
                  size="compact-xs"
                  variant="light"
                  leftSection={<IconPlus size={14} />}
                  onClick={() => dispatch({ type: 'addMissing' })}
                >
                  Add missing combinations
                </Button>
              </Group>
            )}

            {state.options.length > 0 && (
              <VariantGrid
                options={state.options}
                rows={state.rows}
                images={images}
                issues={rowIssues}
                originals={originals}
                reveal={reveal}
                dispatch={dispatch}
                onEdited={edited}
              />
            )}
          </Stack>
        </fieldset>

        {headline && (
          <Alert color="red" icon={<IconAlertTriangle size={16} />} role="alert">
            <Stack gap="xs">
              <Text size="sm">{headline}</Text>
              {messages.map((message) => (
                <Text size="sm" key={message}>
                  {message}
                </Text>
              ))}
              {stale && (
                <Group gap="xs">
                  <Text size="sm">
                    Your edits are still on screen. Note anything you need, then reload.
                  </Text>
                  <Button size="xs" color="red" variant="light" onClick={() => void load(false)}>
                    Discard my edits and reload
                  </Button>
                </Group>
              )}
            </Stack>
          </Alert>
        )}

        <Group
          justify="flex-end"
          gap="xs"
          className={styles.saveBar}
          data-unsaved-variants={dirty || undefined}
        >
          <Button
            variant="default"
            className={styles.saveButton}
            disabled={!dirty || saving}
            onClick={() => {
              if (window.confirm('Discard your unsaved variant changes?')) accept(saved);
            }}
          >
            Discard changes
          </Button>
          <Button
            className={styles.saveButton}
            leftSection={phone ? undefined : <IconDeviceFloppy size={16} />}
            disabled={!dirty}
            loading={saving}
            onClick={save}
          >
            Save variants
          </Button>
        </Group>
      </Stack>

      <Modal
        opened={removal !== null}
        onClose={() => setRemoval(null)}
        title="Remove these variants?"
        size="lg"
      >
        {removal && (
          <Stack>
            <Text size="sm">
              Saving deletes these variants. Any units counted against them are written off in the
              stock history. This cannot be undone.
            </Text>
            <Table.ScrollContainer minWidth={320} mah={360}>
              <Table aria-label="Variants to be removed">
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Variant</Table.Th>
                    <Table.Th>SKU</Table.Th>
                    <Table.Th>Units</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {removal.removed.map((variant) => (
                    <Table.Tr key={variant.id}>
                      <Table.Td>{variant.title}</Table.Td>
                      <Table.Td>{variant.sku}</Table.Td>
                      <Table.Td>{variant.onHand}</Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
            <Group justify="flex-end">
              <Button variant="default" onClick={() => setRemoval(null)}>
                Cancel
              </Button>
              <Button
                color="red"
                onClick={() => {
                  setRemoval(null);
                  void send({ ...removal.body, confirmRemoval: true });
                }}
              >
                Remove {removal.removed.length} and save
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Card>
  );
}
