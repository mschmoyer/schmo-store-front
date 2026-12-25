'use client';

/** Editing and saving the settings. */

import { useCallback, useState } from 'react';

import { DEFAULT_SOCIAL_PREVIEW, type SocialPreviewSettings } from '@/lib/social-preview/settings';

import { sameSettings } from './logic';
import type { FieldErrors, SettingsPatch } from './types';
import { SETTINGS_URL } from './useSocialPreviewData';

/** What `PUT /api/admin/social-preview` answers with. */
interface SaveResponse {
  success?: boolean;
  settings?: SocialPreviewSettings;
  error?: string;
  fields?: FieldErrors;
}

export interface SettingsForm {
  settings: SocialPreviewSettings;
  change: (patch: SettingsPatch) => void;
  /** Put every setting back to "decide for me", without saving. */
  reset: () => void;
  dirty: boolean;
  /** Everything is already on "decide for me". */
  automatic: boolean;
  saving: boolean;
  /** The latest edit is saved and nothing has changed since. */
  justSaved: boolean;
  dismissSaved: () => void;
  error: string | null;
  fieldErrors: FieldErrors;
  /** Resolves to whether the settings were stored. */
  save: () => Promise<boolean>;
}

/**
 * The form's state.
 *
 * @param initial - The stored settings.
 * @param fetchImpl - Replaces `fetch` in tests.
 * @returns {@link SettingsForm}
 */
export function useSettingsForm(
  initial: SocialPreviewSettings,
  fetchImpl: typeof fetch = fetch,
): SettingsForm {
  const [stored, setStored] = useState(initial);
  const [settings, setSettings] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const change = useCallback((patch: SettingsPatch): void => {
    setSettings((current) => ({ ...current, ...patch }));
    setJustSaved(false);
    setError(null);
    setFieldErrors((current) => {
      const cleared = Object.fromEntries(Object.keys(patch).map((name) => [name, undefined]));
      return { ...current, ...cleared };
    });
  }, []);

  const reset = useCallback(() => change(DEFAULT_SOCIAL_PREVIEW), [change]);
  const dismissSaved = useCallback(() => setJustSaved(false), []);

  const save = async (): Promise<boolean> => {
    const sent = settings;
    setSaving(true);
    setError(null);
    setFieldErrors({});
    try {
      const response = await fetchImpl(SETTINGS_URL, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sent),
      });
      const body = (await response.json().catch(() => null)) as SaveResponse | null;
      if (!response.ok || !body?.success || !body.settings) {
        setFieldErrors(body?.fields ?? {});
        setError(body?.error || 'Your changes were not saved. Try again in a moment.');
        return false;
      }
      const { settings: kept } = body;
      setStored(kept);
      /* Anything typed while the save was in flight is newer than what came back. */
      setSettings((current) => (current === sent ? kept : current));
      setJustSaved(true);
      return true;
    } catch {
      setError('Your changes were not saved. Check your connection and try again.');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const dirty = !sameSettings(settings, stored);
  return {
    settings,
    change,
    reset,
    dirty,
    automatic: sameSettings(settings, DEFAULT_SOCIAL_PREVIEW),
    saving,
    justSaved: justSaved && !dirty,
    dismissSaved,
    error,
    fieldErrors,
    save,
  };
}
