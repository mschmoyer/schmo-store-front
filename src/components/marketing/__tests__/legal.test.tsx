import fs from 'fs';
import path from 'path';
import { render, screen } from '@testing-library/react';
import PrivacyPage, { metadata as privacyMeta } from '@/app/privacy/page';
import TermsPage, { metadata as termsMeta } from '@/app/terms/page';
import { LEGAL_DECISIONS, isLegalDraft, showLegalPages } from '../data/legal';

// It asks the database whether to link to the docs, which this renderer cannot wait for. `SiteFooterContent` has its own tests.
jest.mock('../chrome/SiteFooter', () => ({ SiteFooter: () => null }));

const source = (file: string): string => fs.readFileSync(path.join(process.cwd(), file), 'utf8');

describe('legal pages', () => {
  it('counts as a draft until every decision is made, and an empty answer is a decision', () => {
    expect(isLegalDraft({ a: { prompt: 'a', value: 'yes' }, b: { prompt: 'b', value: null } })).toBe(true);
    expect(isLegalDraft({ a: { prompt: 'a', value: 'yes' }, b: { prompt: 'b', value: '' } })).toBe(false);
  });

  it('hides a draft from a production build only', () => {
    expect(showLegalPages(true, 'production')).toBe(false);
    expect(showLegalPages(true, 'development')).toBe(true);
    expect(showLegalPages(false, 'production')).toBe(true);
  });

  it('asks every decision on a page, so none can hold the pages in draft unseen', () => {
    const pages = source('src/app/privacy/page.tsx') + source('src/app/terms/page.tsx')
      + source('src/components/marketing/legal/LegalPage.tsx');
    for (const name of Object.keys(LEGAL_DECISIONS)) {
      expect(pages).toContain(`name="${name}"`);
    }
  });

  it.each([
    ['privacy', PrivacyPage, privacyMeta],
    ['terms', TermsPage, termsMeta],
  ])('shows the draft notice and stays out of search exactly while /%s is unfinished', (_name, Page, meta) => {
    render(<Page />);
    const draft = isLegalDraft();
    expect(screen.queryByText('Draft, not in effect.') !== null).toBe(draft);
    expect(meta.robots).toBe(draft ? 'noindex, nofollow' : 'index, follow');
  });
});
