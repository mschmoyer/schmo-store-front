/**
 * Loading, saving and publishing whatever the customizer has open.
 *
 * The home page's sections and a custom page's live behind different endpoints, while the theme is
 * shared by both. Which endpoint gets what is decided here and nowhere else, from the document's own
 * `page`, so one page's sections cannot be sent to another.
 */

import * as api from '../api';
import { sameDoc } from './reducer';
import type { CustomizerDoc } from './types';

/** A document as loaded, with what the shell needs to frame it. */
export interface LoadedDocument {
  doc: CustomizerDoc;
  published: CustomizerDoc | null;
  storeId: string;
  storeSlug: string;
  storeName: string;
  defaultTitle: string;
  previewToken: string;
}

/**
 * Load the home page, or a custom page with the shop-wide theme.
 * @param slug - The custom page, or null for the home page
 * @returns The draft and what is live
 */
export async function loadDocument(slug: string | null): Promise<LoadedDocument> {
  const [shop, custom] = await Promise.all([api.loadTheme(), slug ? api.loadPage(slug) : null]);
  const frame = {
    storeId: shop.storeId,
    storeSlug: shop.storeSlug,
    storeName: shop.storeName || shop.storeSlug,
    defaultTitle: shop.defaultTitle || shop.storeName || shop.storeSlug,
    previewToken: shop.previewToken,
  };

  if (custom) {
    const { page, published } = custom;
    return {
      ...frame,
      doc: {
        theme: shop.theme ?? {},
        sections: page.sections,
        page: { slug: page.slug, title: page.title, seo: page.seo },
      },
      published: {
        theme: shop.published?.theme ?? {},
        sections: published?.sections ?? [],
        ...(published
          ? { page: { slug: published.slug, title: published.title, seo: published.seo } }
          : {}),
      },
    };
  }

  const home = (from: Pick<api.ThemePayload, 'theme' | 'sections' | 'navigation'>) => ({
    theme: from.theme ?? {},
    sections: from.sections ?? [],
    navigation: from.navigation ?? {},
  });
  return { ...frame, doc: home(shop), published: shop.published ? home(shop.published) : null };
}

/**
 * Whether the shop-wide theme has changes that are not live.
 * @param doc - The working document
 * @param published - What is live
 * @returns True when publishing this document has a theme to publish
 */
export const themeChanged = (doc: CustomizerDoc, published: CustomizerDoc | null): boolean =>
  !sameDoc(doc.theme, published?.theme ?? {});

/**
 * Whether the open page itself, theme aside, differs from another copy of it.
 * @param doc - The working document
 * @param other - The copy to compare with
 * @returns True when its sections, title or search settings differ
 */
export const pageChanged = (doc: CustomizerDoc, other: CustomizerDoc | null): boolean =>
  !sameDoc([doc.sections, doc.page], [other?.sections, other?.page]);

/**
 * Save the parts of a document that changed.
 * @param doc - The working document
 * @param saved - What the server last accepted for the same page
 * @returns A fresh preview token, or null when there was nothing to save
 */
export async function saveDocument(
  doc: CustomizerDoc,
  saved: CustomizerDoc,
): Promise<string | null> {
  const { theme, sections, page, navigation } = doc;
  if (!page) {
    // The menus are edited on another screen too, so they are sent only when they changed here.
    const menus = sameDoc(navigation, saved.navigation) ? {} : { navigation };
    return (await api.saveDraft({ theme, sections, ...menus })).previewToken;
  }

  let token: string | null = null;
  if (pageChanged(doc, saved)) {
    const { slug, title, seo } = page;
    token = (await api.savePage(slug, { title, sections, seo })).previewToken;
  }
  if (!sameDoc(theme, saved.theme)) token = (await api.saveDraft({ theme })).previewToken;
  return token;
}

/**
 * Publish a saved document.
 * @param doc - The document, already saved
 * @param published - What was live before
 * @param pageOnly - Leave unpublished theme changes in the draft. Ignored on the home page.
 * @returns What is live now
 */
export async function publishDocument(
  doc: CustomizerDoc,
  published: CustomizerDoc | null,
  pageOnly = false,
): Promise<CustomizerDoc> {
  if (!doc.page) {
    const { theme, sections, navigation } = await api.publishDraft();
    return { theme: theme ?? {}, sections: sections ?? [], navigation: navigation ?? {} };
  }
  const includeTheme = !pageOnly && themeChanged(doc, published);
  const { page } = await api.publishPage(doc.page.slug, includeTheme);
  return {
    theme: includeTheme ? doc.theme : (published?.theme ?? {}),
    sections: page.sections,
    page: { slug: page.slug, title: page.title, seo: page.seo },
  };
}

/**
 * Turn a restored version into a document.
 * @param content - What the version holds
 * @param theme - The current shop-wide theme, which a page's version does not carry
 * @returns The document to edit
 */
export function versionDocument(
  content: api.VersionContent,
  theme: CustomizerDoc['theme'],
): CustomizerDoc {
  if (content.pageSlug === null) {
    return { theme: content.theme, sections: content.sections, navigation: content.navigation };
  }
  const { pageSlug: slug, title, seo, sections } = content;
  return { theme, sections, page: { slug, title, seo } };
}
