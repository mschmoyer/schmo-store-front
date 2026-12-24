/**
 * Thin client for the storefront-theme admin API.
 *
 * The session cookie authenticates every call. The store is taken
 * from the session server-side, never from anything sent here — a caller cannot
 * address someone else's shop.
 */

import type {
  FontDefinition,
  PageSeo,
  PresetDefinition,
  Section,
  SectionDefinition,
  StoreNavigation,
  StorePage,
  StorePageSummary,
  StorefrontThemeInput,
} from '@/lib/storefront-theme';

export interface ContrastRow {
  pair: string;
  ratio: number;
  required: number;
  passes: boolean;
}

export interface ThemePayload {
  storeId: string;
  storeSlug: string;
  storeName: string;
  /** What the home page is called until the theme has a title of its own. */
  defaultTitle?: string;
  theme: StorefrontThemeInput;
  sections: Section[];
  navigation?: StoreNavigation;
  version: number;
  updatedAt: string | null;
  contrast: ContrastRow[];
  previewToken: string;
  published: {
    theme: StorefrontThemeInput;
    sections: Section[];
    navigation?: StoreNavigation;
    version: number;
    publishedAt: string | null;
  } | null;
  registries: {
    presets: PresetDefinition[];
    fonts: FontDefinition[];
    sections: SectionDefinition[];
  };
}

export interface CatalogPayload {
  collections: Array<{ id: string; name: string; slug: string; productCount: number }>;
  products: Array<{
    id: string;
    name: string;
    sku: string;
    price: number | null;
    imageUrl: string | null;
  }>;
}

/** Thrown for any non-2xx response, carrying the API's field errors when present. */
export class ThemeApiError extends Error {
  readonly status: number;
  readonly fieldErrors?: Record<string, string[]>;

  /**
   * @param message - Human-readable failure
   * @param status - HTTP status
   * @param fieldErrors - Per-field detail from the API
   */
  constructor(message: string, status: number, fieldErrors?: Record<string, string[]>) {
    super(message);
    this.name = 'ThemeApiError';
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

/**
 * Perform an authenticated JSON request against the theme API.
 * @param path - Absolute API path
 * @param init - Fetch options
 * @returns The `data` payload
 */
async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  let body: {
    success?: boolean;
    data?: T;
    error?: string;
    fieldErrors?: Record<string, string[]>;
  } = {};
  try {
    body = (await response.json()) as typeof body;
  } catch {
    // A non-JSON body is itself the error; fall through to the status check.
  }

  if (!response.ok || body.success === false) {
    throw new ThemeApiError(
      body.error ?? `Request failed with ${response.status}`,
      response.status,
      body.fieldErrors,
    );
  }

  return body.data as T;
}

/**
 * Load the draft, the published theme, the registries and a preview token.
 * @returns Everything the customizer needs to boot
 */
export const loadTheme = (): Promise<ThemePayload> =>
  request<ThemePayload>('/api/admin/storefront-theme');

/**
 * Save the draft.
 * @param body - Any of the theme patch, the home page's sections and the menus
 * @returns The saved draft
 */
export const saveDraft = (body: {
  theme?: StorefrontThemeInput;
  sections?: Section[];
  navigation?: StoreNavigation;
}): Promise<ThemePayload> =>
  request<ThemePayload>('/api/admin/storefront-theme', {
    method: 'PUT',
    body: JSON.stringify(body),
  });

/**
 * Promote the draft to published.
 * @returns The published theme
 */
export const publishDraft = (): Promise<ThemePayload> =>
  request<ThemePayload>('/api/admin/storefront-theme/publish', { method: 'POST' });

/**
 * Reset the draft to the published theme, or to a named preset.
 * @param preset - Optional preset id to reset to
 * @returns The restored draft
 */
export const resetDraft = (preset?: string): Promise<ThemePayload> =>
  request<ThemePayload>('/api/admin/storefront-theme/reset', {
    method: 'POST',
    body: JSON.stringify(preset ? { preset } : {}),
  });

/**
 * Load the merchant's collections and products for the picker controls.
 * @returns The catalogue
 */
export const loadCatalog = (): Promise<CatalogPayload> =>
  request<CatalogPayload>('/api/admin/storefront-theme/catalog');

/** A version as the history endpoints return it. Mirrors `VersionContent` in `versions.db.ts`. */
export type VersionContent =
  | {
      pageSlug: null;
      theme: StorefrontThemeInput;
      sections: Section[];
      navigation: StoreNavigation;
    }
  | { pageSlug: string; title: string; sections: Section[]; seo: PageSeo };

export interface PublishedVersion {
  id: string;
  version: number;
  publishedAt: string;
  /** Whether this is what shoppers see now. */
  live: boolean;
  content: VersionContent;
}

/**
 * The address of one custom page's endpoints.
 * @param slug - The page
 * @returns An API path
 */
const pagePath = (slug: string): string => `/api/admin/pages/${encodeURIComponent(slug)}`;

/**
 * List the store's custom pages, for the page switcher.
 * @returns Page summaries
 */
export const loadPages = (): Promise<{ pages: StorePageSummary[] }> =>
  request<{ pages: StorePageSummary[] }>('/api/admin/pages');

/**
 * Load one custom page.
 * @param slug - The page
 * @returns Its draft, and the live copy when it has one
 */
export const loadPage = (slug: string): Promise<{ page: StorePage; published: StorePage | null }> =>
  request(pagePath(slug));

/**
 * Save a custom page's draft.
 * @param slug - The page
 * @param body - Its whole content
 * @returns A fresh preview token
 */
export const savePage = (
  slug: string,
  body: Omit<StorePage, 'slug'>,
): Promise<{ previewToken: string }> =>
  request(pagePath(slug), { method: 'PUT', body: JSON.stringify(body) });

/**
 * Publish a custom page's draft.
 * @param slug - The page
 * @param includeTheme - Also publish the shop-wide theme draft
 * @returns The live page
 */
export const publishPage = (slug: string, includeTheme: boolean): Promise<{ page: StorePage }> =>
  request(`${pagePath(slug)}/publish`, { method: 'POST', body: JSON.stringify({ includeTheme }) });

/**
 * Load the version history.
 * @param slug - A custom page, or undefined for the home page, theme and menus
 * @returns Versions, newest first
 */
export const loadVersions = (slug?: string): Promise<{ versions: PublishedVersion[] }> =>
  request(
    `/api/admin/storefront-theme/versions${slug ? `?page=${encodeURIComponent(slug)}` : ''}`,
  );

/**
 * Copy a published version into the draft. The live shop does not change.
 * @param id - The version
 * @returns What the draft now holds
 */
export const restoreVersion = (id: string): Promise<{ content: VersionContent }> =>
  request(`/api/admin/storefront-theme/versions/${encodeURIComponent(id)}/restore`, {
    method: 'POST',
  });
