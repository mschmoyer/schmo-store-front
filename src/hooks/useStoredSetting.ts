'use client';

import { useCallback, useState } from 'react';

import { useViewScope } from '@/contexts/ViewScopeContext';
import { readViewSettings, writeViewSettings } from '@/lib/viewSettings';

/** What {@link useStoredSetting} needs to know about a setting. */
export interface StoredSettingOptions<T extends string> {
  /** The screen it belongs to. */
  page: string;
  name: string;
  /** Used on a first visit, and in place of a stored value that is no longer offered. */
  fallback: T;
  /** Every value the control offers. */
  allowed: readonly T[];
  /** A choice made by the link that led here. It wins for this visit and is not stored. */
  explicit?: T | null;
}

/**
 * `useState` for a filter, sort or view that should be the same next time.
 *
 * For screens that keep their view in the URL, use `useStoredQuery` instead.
 *
 * @param options - {@link StoredSettingOptions}
 * @returns The value and a setter that also stores it.
 */
export function useStoredSetting<T extends string>({
  page,
  name,
  fallback,
  allowed,
  explicit = null,
}: StoredSettingOptions<T>): [T, (value: T) => void] {
  const scope = useViewScope();
  const [value, setValue] = useState<T>(() => {
    if (explicit !== null) return explicit;
    const stored = readViewSettings(scope, page)?.[name];
    return allowed.find((option) => option === stored) ?? fallback;
  });

  const choose = useCallback(
    (next: T) => {
      setValue(next);
      /* Read again, because several settings share a screen's entry. */
      writeViewSettings(scope, page, { ...readViewSettings(scope, page), [name]: next });
    },
    [scope, page, name]
  );

  return [value, choose];
}

const FLAG = ['true', 'false'] as const;

/**
 * {@link useStoredSetting} for a switch or checkbox.
 *
 * @param page - The screen it belongs to.
 * @param name - The setting.
 * @param fallback - Its value on a first visit.
 * @returns The value and a setter that also stores it.
 */
export function useStoredFlag(
  page: string,
  name: string,
  fallback: boolean
): [boolean, (value: boolean) => void] {
  const [value, choose] = useStoredSetting({
    page,
    name,
    fallback: fallback ? 'true' : 'false',
    allowed: FLAG,
  });
  const chooseFlag = useCallback((next: boolean) => choose(next ? 'true' : 'false'), [choose]);
  return [value === 'true', chooseFlag];
}
