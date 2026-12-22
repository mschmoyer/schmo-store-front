import * as React from 'react';
import type { Metadata } from 'next';
import { generateLandingPageMeta } from '@/components/seo/LandingPageMeta';
import { SiteHeader } from '../chrome/SiteHeader';
import { SiteFooter } from '../chrome/SiteFooter';
import { PageHead } from '../parts/PageHead';
import { Section } from '../parts/Section';
import { isLegalDraft } from '../data/legal';
import { Decision } from './Decision';
import styles from './LegalPage.module.css';

export interface LegalPageProps {
  /** The page's `h1`. */
  title: string;
  /** One sentence on what the page covers. */
  lede: string;
  /** The page's `LegalSection`s. */
  children: React.ReactNode;
}

/**
 * The shared shell of `/privacy` and `/terms`.
 *
 * @param props - {@link LegalPageProps}
 * @returns The page, with a draft notice until every owner decision is made.
 */
export function LegalPage({ title, lede, children }: LegalPageProps): React.JSX.Element {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <PageHead eyebrow="Legal" title={title} lede={lede} />
        <Section ruled tight innerClassName={styles.body}>
          {isLegalDraft() ? (
            <p className={styles.draft} role="note">
              <strong>Draft, not in effect.</strong> Text in [brackets] is still to be decided.
            </p>
          ) : null}
          <p>
            Effective: <Decision name="effectiveDate" />
          </p>
          {children}
        </Section>
      </main>
      <SiteFooter />
    </>
  );
}

export interface LegalSectionProps {
  /** The section's `h2`. */
  heading: string;
  children: React.ReactNode;
}

/**
 * One headed section of a legal page.
 *
 * @param props - {@link LegalSectionProps}
 * @returns The section.
 */
export function LegalSection({ heading, children }: LegalSectionProps): React.JSX.Element {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className={styles.section}>
      <h2 id={id} className={styles.heading}>
        {heading}
      </h2>
      {children}
    </section>
  );
}

/**
 * Metadata for a legal page. A draft asks not to be indexed, so unfinished wording is never what a
 * search engine quotes back.
 *
 * @param input - The page's title, description and canonical URL.
 * @returns Next metadata.
 */
export function legalPageMeta(input: {
  title: string;
  description: string;
  canonicalUrl: string;
}): Metadata {
  const metadata = generateLandingPageMeta(input);
  return isLegalDraft() ? { ...metadata, robots: 'noindex, nofollow' } : metadata;
}
