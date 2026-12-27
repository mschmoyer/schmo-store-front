/**
 * Better Auth, configured for two jobs: turning a Google account into a session row, and letting that
 * person connect an app such as Claude (`oauth/`).
 *
 * Google is the only way in. There are no passwords to steal, stuff, reset or enumerate.
 *
 * The library's own router is not exposed. The only paths forwarded to it are `/api/auth/callback/google`,
 * the four an app needs (`oauth2/authorize`, `oauth2/token`, `oauth2/revoke`, `jwks`) and the discovery
 * documents, each from its own file. Starting a sign-in, signing out, listing sessions, MFA and an app's
 * consent are our own routes. Everything else it can do is unreachable rather than merely unused, which is
 * what keeps its advisories about features we do not have from being about us.
 *
 * Built on first use, never at module load: the secret is validated then, and nothing that merely
 * imports a type from here should pay for it or throw.
 */

import { betterAuth } from 'better-auth';
import { APIError } from 'better-auth/api';
import { db, getPool } from '@/lib/database/connection';
import { getAuthOrigin, getAuthSecret, getGoogleCredentials, usesSecureCookies } from './env';
import { recordAuthEvent, recordSignIn, sourceOf, type EventSource } from './events';
import { oauthPlugins } from './oauth/plugins';
import { COOKIE_PREFIX, SESSION_TTL_SECONDS } from './session-cookie';

/**
 * Split Google's name claims into the two NOT NULL columns `users` has.
 *
 * @param profile - Google's ID-token claims.
 * @returns First and last name; the last may be empty, because not everyone has one.
 */
function splitName(profile: { given_name?: string; family_name?: string; name?: string; email: string }): {
  firstName: string;
  lastName: string;
} {
  return {
    firstName: (profile.given_name || profile.name || profile.email.split('@')[0]).slice(0, 100),
    lastName: (profile.family_name || '').slice(0, 100),
  };
}

/** Name each Better Auth field's column, since this schema is snake_case. */
const timestamps = { createdAt: 'created_at', updatedAt: 'updated_at' };

/**
 * Construct the instance.
 *
 * @returns A configured Better Auth server.
 */
function createAuth() {
  const google = getGoogleCredentials();
  const sourceFrom = (context: { headers?: Headers; request?: Request } | null): EventSource =>
    sourceOf(context?.headers ?? context?.request?.headers ?? new Headers());

  return betterAuth({
    appName: 'RebelShops',
    baseURL: getAuthOrigin(),
    basePath: '/api/auth',
    secret: getAuthSecret(),
    database: getPool(),
    trustedOrigins: [getAuthOrigin()],
    telemetry: { enabled: false },
    // Ours, in src/lib/auth/rate-limit.ts, sits in front of the two routes that reach this.
    rateLimit: { enabled: false },
    // Would turn a session cookie into a signed token. Not routed either; this is the second lock.
    disabledPaths: ['/token'],
    plugins: oauthPlugins(),
    // The library's own page is not routed. Google's state failures land here too, and are passed on.
    onAPIError: { errorURL: '/oauth/error' },

    advanced: {
      cookiePrefix: COOKIE_PREFIX,
      useSecureCookies: usesSecureCookies(),
      database: { generateId: 'uuid' },
    },

    user: {
      modelName: 'users',
      fields: {
        name: 'display_name',
        emailVerified: 'email_verified',
        image: 'image_url',
        ...timestamps,
      },
      additionalFields: {
        firstName: { type: 'string', required: false, fieldName: 'first_name' },
        lastName: { type: 'string', required: false, fieldName: 'last_name' },
      },
    },
    session: {
      modelName: 'auth_sessions',
      fields: {
        userId: 'user_id',
        expiresAt: 'expires_at',
        ipAddress: 'ip_address',
        userAgent: 'user_agent',
        ...timestamps,
      },
      expiresIn: SESSION_TTL_SECONDS,
      // Absolute lifetime. Cookie caching stays off: it would let a revoked session keep working.
      disableSessionRefresh: true,
    },
    account: {
      modelName: 'auth_accounts',
      fields: {
        userId: 'user_id',
        accountId: 'account_id',
        providerId: 'provider_id',
        accessToken: 'access_token',
        refreshToken: 'refresh_token',
        idToken: 'id_token',
        accessTokenExpiresAt: 'access_token_expires_at',
        refreshTokenExpiresAt: 'refresh_token_expires_at',
        ...timestamps,
      },
      updateAccountOnSignIn: false,
      accountLinking: {
        enabled: true,
        // Password-era accounts never verified their address, so requiring that would lock every
        // existing merchant out. Google vouches for the address instead, and `account.create.after`
        // evicts whoever else might have been in the account.
        requireLocalEmailVerified: false,
      },
    },
    verification: {
      modelName: 'auth_verifications',
      fields: { expiresAt: 'expires_at', ...timestamps },
    },

    socialProviders: google
      ? {
          google: {
            ...google,
            disableIdTokenSignIn: true,
            includeGrantedScopes: false,
            // Always let the person choose, so a shared browser cannot sign in as whoever is handy.
            prompt: 'select_account' as const,
            mapProfileToUser: splitName,
          },
        }
      : {},

    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            // An unverified Google address could belong to anyone.
            if (!user.emailVerified) {
              throw new APIError('FORBIDDEN', { code: 'email_not_verified', message: 'Email not verified' });
            }
          },
        },
      },
      account: {
        create: {
          before: async (account) => {
            const existing = await db.query(
              'SELECT 1 FROM auth_accounts WHERE user_id = $1 AND provider_id = $2',
              [account.userId, account.providerId]
            );
            if (existing.rows.length > 0) {
              throw new APIError('FORBIDDEN', {
                code: 'different_google_account',
                message: 'This address is already linked to a different Google account',
              });
            }
            // We call no Google API after sign-in, so holding its tokens would only be a liability.
            return {
              data: {
                accessToken: null,
                refreshToken: null,
                idToken: null,
                accessTokenExpiresAt: null,
                refreshTokenExpiresAt: null,
              },
            };
          },
          after: async (account, context) => {
            // Whoever registered this address may not have owned it. Now that its owner has proved
            // they do, the old password dies and so does every session opened before this moment.
            await db.query('UPDATE users SET password_hash = NULL, email_verified = TRUE WHERE id = $1', [
              account.userId,
            ]);
            await db.query('DELETE FROM auth_sessions WHERE user_id = $1 AND created_at < $2', [
              account.userId,
              account.createdAt,
            ]);
            await recordAuthEvent(account.userId, 'google_linked', sourceFrom(context));
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const user = await db.query('SELECT 1 FROM users WHERE id = $1 AND is_active = TRUE', [
              session.userId,
            ]);
            if (user.rows.length === 0) {
              throw new APIError('FORBIDDEN', { code: 'account_disabled', message: 'Account disabled' });
            }
          },
          after: async (session) => {
            await recordSignIn(session.userId, {
              ip: session.ipAddress || null,
              userAgent: session.userAgent || null,
            });
          },
        },
      },
    },
  });
}

let cached: ReturnType<typeof createAuth> | null = null;

/**
 * The shared Better Auth instance.
 *
 * @returns The instance, built on first call.
 * @throws When `JWT_SECRET` or the database is not configured.
 */
export function getAuth(): ReturnType<typeof createAuth> {
  cached ??= createAuth();
  return cached;
}
