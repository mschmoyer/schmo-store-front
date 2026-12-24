'use client';

/**
 * A screen whose view lives in the URL, remembered for a visit whose URL says nothing.
 *
 * The URL stays the truth: a bookmark, a shared link and the Back button all mean exactly what they
 * say, and storage is read only when the address names no part of the view.
 *
 * That only works if a bare address always means "I did not say". So every view this writes names at
 * least its `marker` parameter, and a bare visit is replaced with the full address of what it shows.
 * Otherwise "All" would be a bare address, and pressing Back to it would bring back the filter the
 * merchant had just left.
 */

import { useCallback, useEffect, useMemo } from 'react';
import { usePathname, useRouter, useSearchParams, type ReadonlyURLSearchParams } from 'next/navigation';

import { useViewScope } from '@/contexts/ViewScopeContext';
import { readViewSettings, writeViewSettings } from '@/lib/viewSettings';

/** How a screen uses its query string. Declare it outside the component. */
export interface StoredQueryConfig {
  /** The screen, as a storage name. */
  page: string;
  /** Parameters worth remembering: filters, sort and page size. */
  remembered: readonly string[];
  /** Other parameters that make an address explicit, such as the search text and page number. */
  transient: readonly string[];
  /** Always present in an address this screen writes, with the value its absence has always meant. */
  marker: { name: string; whenAbsent: string };
  /** What a first visit shows, where that differs from `marker.whenAbsent`. */
  firstVisit?: string;
}

/** What {@link useStoredQuery} returns. */
export interface StoredQuery {
  /** The view to show: the address's, or what was remembered. */
  query: ReadonlyURLSearchParams | URLSearchParams;
  /** Merge changes into the address, remembering any that are worth it. Empty values are removed. */
  write: (
    changes: Record<string, string | number | null | undefined>,
    options?: { replace?: boolean }
  ) => void;
}

/**
 * Read and write a screen's view.
 *
 * @param config - {@link StoredQueryConfig}
 * @returns The view and its writer.
 */
export function useStoredQuery(config: StoredQueryConfig): StoredQuery {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const scope = useViewScope();

  const explicit = [...config.remembered, ...config.transient].some((name) => searchParams.has(name));

  const query = useMemo(() => {
    if (explicit) return searchParams;
    /* Parameters this screen does not own, such as `import=1`, are carried along. */
    const next = new URLSearchParams(searchParams.toString());
    next.set(config.marker.name, config.firstVisit ?? config.marker.whenAbsent);
    const stored = readViewSettings(scope, config.page) ?? {};
    for (const name of config.remembered) if (stored[name]) next.set(name, stored[name]);
    return next;
  }, [config, explicit, scope, searchParams]);

  useEffect(() => {
    if (!explicit) router.replace(`${pathname}?${query.toString()}`, { scroll: false });
  }, [explicit, pathname, query, router]);

  const write = useCallback<StoredQuery['write']>(
    (changes, options) => {
      const next = new URLSearchParams(query.toString());
      for (const [name, value] of Object.entries(changes)) {
        if (value === null || value === undefined || value === '') next.delete(name);
        else next.set(name, String(value));
      }
      if (!next.has(config.marker.name)) next.set(config.marker.name, config.marker.whenAbsent);

      /* Turning a page of a list someone linked to is not a choice of how to see it. */
      if (Object.keys(changes).some((name) => config.remembered.includes(name))) {
        writeViewSettings(
          scope,
          config.page,
          Object.fromEntries(
            config.remembered.flatMap((name) => {
              const value = next.get(name);
              return value ? [[name, value]] : [];
            })
          )
        );
      }

      const url = `${pathname}?${next.toString()}`;
      if (options?.replace) router.replace(url, { scroll: false });
      else router.push(url, { scroll: false });
    },
    [config, pathname, query, router, scope]
  );

  return { query, write };
}
