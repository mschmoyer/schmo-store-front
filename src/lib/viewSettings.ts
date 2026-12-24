/**
 * How a screen was last left: its filters, sort and page size, kept in this browser.
 *
 * Only choices from a fixed set belong here. Search text does not: on the orders and customers screens
 * it is people's names and email addresses. Neither does the page number, which means nothing once the
 * list has changed.
 *
 * Everything read back is untrusted. It may be from an older version of the screen, or edited by hand,
 * and storage may be blocked or full, so every failure reads as "nothing stored".
 */

const PREFIX = 'rebelshops:view:v1';

/** Settings by name. Strings only, so that they can be moved to and from a query string. */
export type ViewSettings = Record<string, string>;

/**
 * Name the storage entry for one screen.
 *
 * @param scope - Whose settings: the user and the store. See `ViewScopeProvider`.
 * @param page - The screen.
 * @returns The key.
 */
export function viewSettingsKey(scope: string, page: string): string {
  return `${PREFIX}:${scope}:${page}`;
}

/**
 * Read a screen's settings.
 *
 * @param scope - Whose settings, or null when nobody is signed in.
 * @param page - The screen.
 * @returns What was stored, or null when there is nothing usable.
 */
export function readViewSettings(scope: string | null, page: string): ViewSettings | null {
  if (!scope || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(viewSettingsKey(scope, page));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    );
  } catch {
    return null;
  }
}

/**
 * Store a screen's settings, replacing what was there.
 *
 * @param scope - Whose settings, or null when nobody is signed in, which stores nothing.
 * @param page - The screen.
 * @param settings - What to keep.
 * @returns Nothing. A browser that refuses to store simply forgets.
 */
export function writeViewSettings(scope: string | null, page: string, settings: ViewSettings): void {
  if (!scope || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(viewSettingsKey(scope, page), JSON.stringify(settings));
  } catch {
    /* Private browsing, a full quota or a policy. The screen works without it. */
  }
}
