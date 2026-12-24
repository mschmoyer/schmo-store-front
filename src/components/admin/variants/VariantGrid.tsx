'use client';

/**
 * The variants as a table that stays usable at 2,048 rows.
 *
 * Only one page is ever in the document. Selection is by row key and spans pages, so "select all
 * matching" followed by one bulk edit changes rows that were never drawn.
 */

import React, { useCallback, useMemo, useState } from 'react';
import { Button, Checkbox, Group, NativeSelect, Pagination, Stack, Table, Text, TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';

import { BulkEditBar } from './BulkEditBar';
import { rowTitle, type DraftOption, type DraftRow, type EditorAction, type RowFields } from './editorState';
import { ImagePickerModal, type ProductImage } from './ImagePickerModal';
import type { RowIssue } from './issues';
import { VariantRow } from './VariantRow';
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

  return (
    <Stack gap="xs">
      <Group align="flex-end" gap="xs">
        <TextInput
          size="xs"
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
            label={`Filter by ${option.name}`}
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
            label={`Only the ${issues.size} with problems`}
            checked={onlyProblems}
            onChange={(event) => {
              setOnlyProblems(event.currentTarget.checked);
              setPage(1);
            }}
          />
        )}
      </Group>

      <Group gap="xs">
        <Text size="sm" aria-live="polite">
          {matching.length.toLocaleString('en-US')} of {rows.length.toLocaleString('en-US')} variants,{' '}
          {chosen.length.toLocaleString('en-US')} selected
        </Text>
        <Button
          size="compact-xs"
          variant="subtle"
          onClick={() => select(matching.map((row) => row.key), true)}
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
              onClick={() => {
                dispatch({ type: 'removeRows', rows: chosen });
                setSelected(new Set());
              }}
            >
              Remove selected
            </Button>
          </>
        )}
      </Group>

      {chosen.length > 0 && (
        <BulkEditBar
          count={chosen.length}
          onApply={(change) => patch(chosen, change)}
          onImage={() => setPicking('bulk')}
        />
      )}

      <Table.ScrollContainer minWidth={1450}>
        <Table aria-label="Variants" verticalSpacing={4} horizontalSpacing={6}>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>
                <Checkbox
                  aria-label="Select every variant on this page"
                  checked={visible.length > 0 && onPage === visible.length}
                  indeterminate={onPage > 0 && onPage < visible.length}
                  onChange={(event) =>
                    select(visible.map((row) => row.key), event.currentTarget.checked)
                  }
                />
              </Table.Th>
              <Table.Th>Variant</Table.Th>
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

      {pages > 1 && (
        <Pagination
          size="sm"
          total={pages}
          value={current}
          onChange={setPage}
          getItemProps={(item) => ({ 'aria-label': `Page ${item}` })}
          getControlProps={(control) => ({ 'aria-label': `${control} page` })}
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
