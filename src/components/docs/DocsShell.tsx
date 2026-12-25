import * as React from 'react';
import Link from 'next/link';
import { SiteFooter } from '@/components/marketing/chrome/SiteFooter';
import { Wordmark } from '@/components/marketing/chrome/Wordmark';
import { ROUTES } from '@/components/marketing/data/routes';
import { DOCS_PAGES, docsPage, type DocsSlug } from './pages';
import styles from './DocsShell.module.css';

export interface DocsShellProps {
  /** The page being read. */
  slug: DocsSlug;
  /** Drawn beside the heading. */
  aside?: React.ReactNode;
  /** Everything below the heading. */
  children: React.ReactNode;
}

/**
 * The frame every docs page shares: the site's mark, the docs menu, the page's heading.
 *
 * @param props - {@link DocsShellProps}
 * @returns The whole page.
 */
export function DocsShell({ slug, aside, children }: DocsShellProps): React.JSX.Element {
  const { title, lede } = docsPage(slug);

  return (
    <>
      <a className={styles.skipLink} href="#main">
        Skip to content
      </a>
      <header className={styles.header}>
        <div className={styles.bar}>
          <Link href={ROUTES.home} className={styles.brand} aria-label="RebelShops home">
            <Wordmark size={30} />
          </Link>
          <Link href="/docs/connect" className={styles.crumb}>
            Docs
          </Link>
        </div>
      </header>

      <div className={styles.wrap}>
        <nav className={styles.menu} aria-label="Docs pages">
          <ul>
            {DOCS_PAGES.map((page) => (
              <li key={page.slug}>
                <Link href={`/docs/${page.slug}`} aria-current={page.slug === slug ? 'page' : undefined}>
                  {page.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <main id="main" className={styles.main}>
          <div className={aside ? styles.hero : undefined}>
            <div>
              <h1 className={styles.title}>{title}</h1>
              <p className={styles.lede}>{lede}</p>
            </div>
            {aside}
          </div>
          {children}
          <p className={styles.markdown}>
            <a href={`/docs/${slug}.md`}>View this page as Markdown</a>
          </p>
        </main>
      </div>

      <SiteFooter />
    </>
  );
}

export interface DocsSectionProps {
  title: string;
  children: React.ReactNode;
}

/**
 * A titled part of a docs page.
 *
 * @param props - {@link DocsSectionProps}
 * @returns The section.
 */
export function DocsSection({ title, children }: DocsSectionProps): React.JSX.Element {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className={styles.section}>
      <h2 id={id} className={styles.heading}>
        {title}
      </h2>
      {children}
    </section>
  );
}
