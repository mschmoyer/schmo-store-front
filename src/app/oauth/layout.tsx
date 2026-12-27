import type { Metadata } from 'next';
import Image from '@/components/ui/Image';
import Link from 'next/link';
import styles from '@/app/login/Login.module.css';

/** Every page here belongs to one person's one request. None has anything for a search engine. */
export const metadata: Metadata = { title: 'Connect an app', robots: { index: false, follow: false } };

interface OAuthLayoutProps {
  children: React.ReactNode;
}

/**
 * The frame around the consent page and its explanations. The same as sign-in, which often comes just before.
 *
 * @param props - {@link OAuthLayoutProps}
 * @returns The page.
 */
export default function OAuthLayout({ children }: OAuthLayoutProps): React.ReactElement {
  return (
    <div className={styles.page}>
      <header className={styles.masthead}>
        <Link href="/" className={styles.brand} aria-label="RebelShops home">
          <Image
            src="/brand/logo-horizontal.svg"
            alt="RebelShops"
            width={134}
            height={22}
            priority
            className={styles.brandMark}
          />
        </Link>
      </header>
      <main className={styles.main}>
        <div className={styles.card}>{children}</div>
      </main>
    </div>
  );
}
