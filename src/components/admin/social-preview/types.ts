/** What `/api/admin/social-preview` sends and what the editor passes around. */

import type { SocialPreviewSettings } from '@/lib/social-preview/settings';

export type SettingName = keyof SocialPreviewSettings;

/** Changes to some of the settings. */
export type SettingsPatch = Partial<SocialPreviewSettings>;

/** A message per setting the server refused. */
export type FieldErrors = Partial<Record<SettingName, string>>;

/** What is used wherever a setting is left empty. */
export interface SocialPreviewDefaults {
  headline: string | null;
  tagline: string | null;
  image: string | null;
  logo: string | null;
  shareTitle: string | null;
  shareDescription: string | null;
}

export interface SocialPreviewStore {
  name: string;
  slug: string;
  url: string;
  isPublic: boolean;
}

export interface SocialPreviewProduct {
  id: string;
  name: string;
  imageUrl: string | null;
}

export interface SocialPreviewData {
  settings: SocialPreviewSettings;
  defaults: SocialPreviewDefaults;
  store: SocialPreviewStore;
  products: SocialPreviewProduct[];
  /** All of the store's published products, which can be more than `products` lists. */
  publishedProducts: number;
}

/** A picture's size in pixels. */
export interface PictureSize {
  width: number;
  height: number;
}

/** What every group of controls needs. */
export interface ControlGroupProps {
  settings: SocialPreviewSettings;
  errors: FieldErrors;
  onChange: (patch: SettingsPatch) => void;
}
