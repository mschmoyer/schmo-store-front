import type { Metadata } from 'next';
import Image from '@/components/ui/Image';
import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { DevLogin, GoogleButton } from '@/components/auth';
import { getGoogleCredentials, isDevLoginEnabled } from '@/lib/auth/env';
import { safeReturnPath } from '@/lib/auth/request-origin';
import { getSessionFromHeaders } from '@/lib/auth/session';
import appSkin from '@/components/auth/AppSignIn.module.css';
import styles from './Login.module.css';

export const metadata: Metadata = { title: 'Sign in' };

/** Reads the session and the environment, so it can never be prerendered. */
export const dynamic = 'force-dynamic';

const DEFAULT_ERROR = 'Google sign-in didn’t finish. Try again.';

/** Codes the callback can come back with. Anything else gets {@link DEFAULT_ERROR}. */
const ERRORS: Record<string, string> = {
  access_denied: 'Google sign-in was cancelled.',
  email_not_verified: 'Google hasn’t verified that email address, so we can’t use it to sign you in.',
  account_not_linked: 'Google hasn’t verified that email address, so we can’t use it to sign you in.',
  account_disabled: 'That account is disabled. Contact support if you think this is a mistake.',
  different_google_account:
    'That email already belongs to a store linked to a different Google account. Sign in with the original one, or contact support.',
};

interface LoginPageProps {
  searchParams: Promise<{ next?: string | string[]; error?: string | string[] }>;
}

/**
 * `/login` — sign in with Google. There is no other way in.
 *
 * @param props - {@link LoginPageProps}
 * @returns The sign-in page.
 */
export default async function LoginPage({ searchParams }: LoginPageProps): Promise<React.ReactElement> {
  const params = await searchParams;
  const next = safeReturnPath(params.next, '/admin');
  const fromApp = next.startsWith('/api/auth/mobile/authorize?');
  const cls = (name: string): string => (fromApp ? `${styles[name]} ${appSkin[name]}` : styles[name]);
  const error = typeof params.error === 'string' ? (ERRORS[params.error] ?? DEFAULT_ERROR) : null;

  // Not when `next` was given: a caller sending someone here from a page they already had open means
  // for them to sign in again.
  const session = params.next || error ? null : await getSessionFromHeaders(await headers()).catch(() => null);
  if (session) redirect(session.storeId ? '/admin' : '/create-store');

  return (
    <div className={cls('page')} data-mobile-auth={fromApp || undefined}>
      <header className={cls('masthead')}>
        <Link href="/" className={styles.brand} aria-label="RebelShops home">
          <Image
            src={fromApp ? '/brand/app-lockup.svg' : '/brand/logo-horizontal.svg'}
            alt="RebelShops"
            width={fromApp ? 192 : 134}
            height={fromApp ? 150 : 22}
            priority
            className={cls('brandMark')}
          />
        </Link>
      </header>

      <main className={cls('main')}>
        <div className={cls('card')}>
          {!fromApp ? <span className={styles.eyebrow}>Welcome back</span> : null}
          <h1 className={styles.title}>Sign in</h1>
          <p className={styles.subtitle}>
            Use the Google account for the email on your store. We don’t use passwords.
          </p>

          {error ? (
            <div className={styles.alert} role="alert">
              <p className={styles.alertText}>{error}</p>
            </div>
          ) : null}

          {getGoogleCredentials() ? (
            <GoogleButton next={next} />
          ) : (
            <div className={styles.alert} role="status">
              <p className={styles.alertText}>Google sign-in is not set up on this server yet.</p>
            </div>
          )}

          {isDevLoginEnabled() ? <DevLogin next={next} /> : null}

          <p className={cls('footer')}>
            No store yet? <Link href="/create-store">Start for $1</Link>
          </p>
        </div>
      </main>
    </div>
  );
}
