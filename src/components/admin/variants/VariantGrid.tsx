'use client';

/**
 * The variants as a table, or a list on a phone, that stays usable at 2,048 rows.
 *
 * Only one page is ever in the document. Selection is by row key and spans pages, so "select all
 * matching" followed by one bulk edit changes rows that were never drawn.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Group, NativeSelect, Pagination, Stack, Table, Text, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';

import { BulkEditBar } from './BulkEditBar';
import { rowTitle, type DraftOption, type DraftRow, type EditorAction, type RowFields } from './editorState';
import { ImagePickerModal, type ProductImage } from './ImagePickerModal';
import type { RowIssue } from './issues';
import { useIsPhone } from './useIsPhone';
import { VariantList } from './VariantList';
import { VariantRow } from './VariantRow';
import { VariantSheet } from './VariantSheet';
import styles from './variants.module.css';

/** Rows per page. */
export const PAGE_SIZE = 50;

const HEADINGS = [
  'SKU', 'Barcode', 'Price', 'Sale price', 'Cost', 'Stock', 'Weight', 'Ships', 'Track',
  'Backorder', 'Visible', 'Image', 'Sourcing link', 'Remove',
];

/** Props for {@link VariantGrid}. */
export interface VariantGridProps {
  options: readonly DraftOption[];
  rows: readonly DraftRow[];
  images: readonly ProductImage[];
  issues: ReadonlyMap<string, readonly RowIssue[]>;
  /** Each saved row as it was loaded, by id. */
  originals: ReadonlyMap<string, string>;
  /** A row to bring into view and focus. A new object asks again. */
  reveal: { key: string } | null;
  dispatch: (action: EditorAction) => void;
  onEdited: (keys: readonly string[]) => void;
}

/**
 * Filter, page, select, bulk edit and edit cells.
 *
 * @param props - {@link VariantGridProps}
 * @returns The grid.
 */
export function VariantGrid({
  options,
  rows,
  images,
  issues,
  originals,
  reveal,
  dispatch,
  onEdited,
}: VariantGridProps): React.ReactElement {
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [onlyProblems, setOnlyProblems] = useState(false);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  /** A row key, `bulk`, or null when the picker is closed. */
  const [picking, setPicking] = useState<string | null>(null);
  const phone = useIsPhone();
  const [selecting, setSelecting] = useState(false);
  /** The variant open in the sheet, and the list that Previous and Next walk. */
  const [sheet, setSheet] = useState<{ key: string; walk: readonly string[] } | null>(null);
  const [revealed, setRevealed] = useState<VariantGridProps['reveal']>(null);
  const root = useRef<HTMLDivElement>(null);

  const titles = useMemo(
    () => new Map(rows.map((row) => [row.key, rowTitle(options, row)])),
    [options, rows]
  );
  const matching = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter(
      (row) =>
        (!onlyProblems || issues.size === 0 || issues.has(row.key)) &&
        options.every((option, at) => {
          const wanted = filters[option.key];
          // A filter naming a value since removed filters nothing.
          return !wanted || !option.values.some((v) => v.key === wanted) || row.choices[at] === wanted;
        }) &&
        (!term ||
          `${titles.get(row.key)} ${row.sku} ${row.barcode}`.toLowerCase().includes(term))
    );
  }, [rows, options, filters, search, titles, onlyProblems, issues]);

  // Shows the page holding the row, dropping the filters only if they hide it.
  if (reveal !== revealed) {
    setRevealed(reveal);
    if (reveal) {
      let at = matching.findIndex((row) => row.key === reveal.key);
      if (at < 0) {
        setSearch('');
        setFilters({});
        setOnlyProblems(false);
        at = rows.findIndex((row) => row.key === reveal.key);
      }
      setPage(Math.floor(Math.max(at, 0) / PAGE_SIZE) + 1);
      setSelecting(false);
    }
  }

  useEffect(() => {
    if (!reveal) return;
    const row = root.current?.querySelector(`[data-row="${reveal.key}"]`);
    const target = row?.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      row?.querySelector<HTMLElement>('button, input');
    target?.scrollIntoView?.({ block: 'center', inline: 'center' });
    target?.focus({ preventScroll: true });
  }, [reveal]);

  const pages = Math.max(1, Math.ceil(matching.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const visible = matching.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const chosen = useMemo(
    () => rows.filter((row) => selected.has(row.key)).map((row) => row.key),
    [rows, selected]
  );
  const onPage = visible.filter((row) => selected.has(row.key)).length;

  const select = useCallback((keys: readonly string[], on: boolean) => {
    setSelected((before) => {
      const next = new Set(before);
      keys.forEach((key) => (on ? next.add(key) : next.delete(key)));
      return next;
    });
  }, []);
  const selectOne = useCallback((key: string, on: boolean) => select([key], on), [select]);
  const patch = useCallback(
    (keys: readonly string[], change: Partial<RowFields>) => {
      dispatch({ type: 'patchRows', rows: keys, patch: change });
      onEdited(keys);
    },
    [dispatch, onEdited]
  );
  const patchOne = useCallback(
    (key: string, change: Partial<RowFields>) => patch([key], change),
    [patch]
  );
  const remove = useCallback(
    (key: string) => dispatch({ type: 'removeRows', rows: [key] }),
    [dispatch]
  );
  const imageUrl = (id: string | null): string | null =>
    id ? (images.find((image) => image.id === id)?.url ?? `/api/media/${id}`) : null;

  const matchingRef = useRef(matching);
  useEffect(() => {
    matchingRef.current = matching;
  }, [matching]);
  // Stable, so opening the sheet does not redraw every row.
  const open = useCallback(
    (key: string) => setSheet({ key, walk: matchingRef.current.map((row) => row.key) }),
    []
  );
  const walk = useMemo(() => {
    if (!sheet) return [];
    const have = new Set(rows.map((row) => row.key));
    return sheet.walk.filter((key) => have.has(key));
  }, [sheet, rows]);
  const openRow = phone && sheet ? rows.find((row) => row.key === sheet.key) : undefined;
  const openAt = openRow ? walk.indexOf(openRow.key) : 0;
  const closeSheet = (): void => {
    const at = matching.findIndex((row) => row.key === sheet?.key);
    if (at >= 0) setPage(Math.floor(at / PAGE_SIZE) + 1);
    setSheet(null);
  };

  const bulk = chosen.length > 0 && (
    <BulkEditBar
      count={chosen.length}
      onApply={(change) => patch(chosen, change)}
      onImage={() => setPicking('bulk')}
    />
  );
  const removeChosen = (): void => {
    dispatch({ type: 'removeRows', rows: chosen });
    setSelected(new Set());
  };
  const selectMatching = (): void => select(matching.map((row) => row.key), true);

  return (
    <Stack gap="xs" ref={root}>
      <Group align="flex-end" gap="xs" className={styles.filters}>
        <TextInput
          size="xs"
          className={styles.search}
          label="Find variants"
          placeholder="Name, SKU or barcode"
          leftSection={<IconSearch size={14} />}
          value={search}
          onChange={(event) => {
            setSearch(event.currentTarget.value);
            setPage(1);
          }}
        />
        {options.map((option) => (
          <NativeSelect
            key={option.key}
            size="xs"
            className={styles.filter}
            label={phone ? option.name : `Filter by ${option.name}`}
            aria-label={`Filter by ${option.name}`}
            data={[
              { value: '', label: 'All' },
              ...option.values.map((value) => ({ value: value.key, label: value.value })),
            ]}
            value={filters[option.key] ?? ''}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setFilters((before) => ({ ...before, [option.key]: value }));
              setPage(1);
            }}
          />
        ))}
        {issues.size > 0 && (
          <Checkbox
            className={styles.onlyProblems}
            label={`Only the ${issues.size} with problems`}
            checked={onlyProblems}
            onChange={(event) => {
              setOnlyProblems(event.currentTarget.checked);
              setPage(1);
            }}
          />
        )}
      </Group>

      {phone ? (
        <VariantList
          options={options}
          rows={visible}
          titles={titles}
          originals={originals}
          issues={issues}
          imageUrl={imageUrl}
          total={rows.length}
          matching={matching.length}
          selecting={selecting}
          selected={selected}
          chosen={chosen.length}
          bulk={bulk}
          onSelecting={(on) => {
            setSelecting(on);
            if (!on) setSelected(new Set());
          }}
          onSelectAll={selectMatching}
          onSelect={selectOne}
          onRemoveChosen={removeChosen}
          onOpen={open}
        />
      ) : (
        <>
          <Group gap="xs">
            <Text size="sm" aria-live="polite">
              {matching.length.toLocaleString('en-US')} of {rows.length.toLocaleString('en-US')} variants,{' '}
              {chosen.length.toLocaleString('en-US')} selected
            </Text>
            <Button
              size="compact-xs"
              variant="subtle"
              onClick={selectMatching}
            >
              Select all {matching.length.toLocaleString('en-US')} matching
            </Button>
            {chosen.length > 0 && (
              <>
                <Button size="compact-xs" variant="subtle" onClick={() => setSelected(new Set())}>
                  Clear selection
                </Button>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="red"
                  disabled={chosen.length === rows.length}
                  onClick={removeChosen}
                >
                  Remove selected
                </Button>
              </>
            )}
          </Group>

          {bulk}

          <Table.ScrollContainer minWidth={1450}>
            <Table aria-label="Variants" verticalSpacing={4} horizontalSpacing={6}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th className={styles.selectCell}>
                    <Checkbox
                      aria-label="Select every variant on this page"
                      checked={visible.length > 0 && onPage === visible.length}
                      indeterminate={onPage > 0 && onPage < visible.length}
                      onChange={(event) =>
                        select(visible.map((row) => row.key), event.currentTarget.checked)
                      }
                    />
                  </Table.Th>
                  <Table.Th className={styles.title}>Variant</Table.Th>
                  {HEADINGS.map((heading) => (
                    <Table.Th key={heading} className={styles.heading}>
                      {heading}
                    </Table.Th>
                  ))}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {visible.map((row) => (
                  <VariantRow
                    key={row.key}
                    row={row}
                    title={titles.get(row.key) ?? ''}
                    imageUrl={imageUrl(row.imageMediaId)}
                    selected={selected.has(row.key)}
                    removable={rows.length > 1}
                    issues={issues.get(row.key)}
                    onSelect={selectOne}
                    onPatch={patchOne}
                    onRemove={remove}
                    onImage={setPicking}
                  />
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </>
      )}

      {pages > 1 && phone && (
        <Group justify="space-between" wrap="nowrap">
          <Button
            variant="default"
            className={styles.target}
            aria-label="previous page"
            disabled={current === 1}
            onClick={() => setPage(current - 1)}
          >
            Previous
          </Button>
          <Text size="sm">
            Page {current} of {pages}
          </Text>
          <Button
            variant="default"
            className={styles.target}
            aria-label="next page"
            disabled={current === pages}
            onClick={() => setPage(current + 1)}
          >
            Next
          </Button>
        </Group>
      )}
      {pages > 1 && !phone && (
        <Pagination
          size="sm"
          total={pages}
          value={current}
          onChange={setPage}
          getItemProps={(item) => ({ 'aria-label': `Page ${item}` })}
          getControlProps={(control) => ({ 'aria-label': `${control} page` })}
        />
      )}

      {phone && (
        <VariantSheet
          row={openRow}
          title={openRow ? (titles.get(openRow.key) ?? '') : ''}
          imageUrl={openRow ? imageUrl(openRow.imageMediaId) : null}
          issues={openRow && issues.get(openRow.key)}
          removable={rows.length > 1}
          at={openAt}
          count={walk.length}
          covered={picking !== null}
          onStep={(by) => sheet && setSheet({ ...sheet, key: walk[openAt + by] })}
          onClose={closeSheet}
          onPatch={patchOne}
          onRemove={(key) => {
            remove(key);
            setSheet(null);
          }}
          onImage={setPicking}
        />
      )}

      <ImagePickerModal
        opened={picking !== null}
        images={images}
        selected={rows.find((row) => row.key === picking)?.imageMediaId ?? null}
        onClose={() => setPicking(null)}
        onPick={(imageMediaId) => {
          if (picking) patch(picking === 'bulk' ? chosen : [picking], { imageMediaId });
          setPicking(null);
        }}
      />
    </Stack>
  );
}
