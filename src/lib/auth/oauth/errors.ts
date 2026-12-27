/** What a merchant is told when an app cannot connect. Safe to import from the browser. */

/** One explanation. */
export interface AppError {
  title: string;
  body: string;
}

const REFUSED: AppError = {
  title: 'This app can’t connect',
  body: 'We couldn’t check who it is, or it asked for something we don’t allow. Nothing was shared. Try again from the app, and if it happens again, tell whoever makes it.',
};

const TRY_AGAIN: AppError = {
  title: 'That didn’t work',
  body: 'Something went wrong between the app and RebelShops. Nothing was shared. Go back to the app and connect again.',
};

/**
 * Every code the error page knows. The library's others are for the app's developer, and any code it adds
 * later becomes {@link REFUSED}.
 */
const APP_ERRORS: Record<string, AppError> = {
  expired: {
    title: 'This request has run out',
    body: 'For safety, a request to connect only lasts 30 minutes. Nothing was shared. Go back to the app and connect again.',
  },
  refused: REFUSED,
  slow_down: {
    title: 'Too many attempts',
    body: 'Wait a few minutes, then connect again from the app.',
  },
  temporarily_unavailable: {
    title: 'We couldn’t reach the app',
    body: 'We check an app’s own website before letting it in, and it isn’t answering. Wait a minute, then connect again from the app.',
  },
  server_error: TRY_AGAIN,
};

/** Codes from the OAuth standards and the library that mean an app's request was refused. */
const REFUSAL_CODES = new Set([
  'invalid_client',
  'invalid_client_metadata',
  'invalid_redirect',
  'invalid_redirect_uri',
  'invalid_request',
  'invalid_scope',
  'invalid_target',
  'unauthorized_client',
  'unsupported_response_type',
  'access_denied',
]);

/**
 * Turn whatever the library said into a code the error page knows.
 *
 * @param code - From an answer or an address.
 * @returns A key {@link appError} accepts.
 */
export function appErrorCode(code: unknown): string {
  if (typeof code === 'string' && Object.hasOwn(APP_ERRORS, code)) return code;
  return typeof code === 'string' && REFUSAL_CODES.has(code) ? 'refused' : 'server_error';
}

/**
 * Look an explanation up.
 *
 * @param code - From the page's address, so anything at all.
 * @returns The explanation, or `null` for a code that is not about an app.
 */
export function appError(code: unknown): AppError | null {
  if (typeof code !== 'string') return null;
  if (Object.hasOwn(APP_ERRORS, code)) return APP_ERRORS[code];
  return REFUSAL_CODES.has(code) ? REFUSED : null;
}
