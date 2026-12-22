/**
 * Passkeys (WebAuthn), used here as a second factor rather than as a way to sign in.
 *
 * The phishing-resistant option: the browser will only answer for the origin the key was made on.
 */

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { db } from '@/lib/database/connection';
import { getAuthOrigin } from '../env';
import type { UserSession } from '../session';

type Purpose = 'register' | 'verify';

/** A passkey as shown to its owner. */
export interface PasskeySummary {
  id: string;
  name: string;
  createdAt: string;
  lastUsedAt: string | null;
}

interface CredentialRow extends Record<string, unknown> {
  id: string;
  credential_id: string;
  public_key: Buffer;
  counter: string;
  transports: string[];
}

/** @returns The relying-party id: this deployment's bare hostname. */
const relyingPartyId = (): string => new URL(getAuthOrigin()).hostname;

/**
 * Remember a challenge for this session, replacing any earlier one.
 *
 * @param sessionId - The caller's session.
 * @param purpose - What it is for.
 * @param challenge - The challenge just issued.
 */
async function saveChallenge(sessionId: string, purpose: Purpose, challenge: string): Promise<void> {
  await db.query(
    `INSERT INTO auth_challenges (session_id, purpose, challenge, expires_at)
     VALUES ($1, $2, $3, now() + interval '5 minutes')
     ON CONFLICT (session_id, purpose) DO UPDATE
        SET challenge = EXCLUDED.challenge, expires_at = EXCLUDED.expires_at`,
    [sessionId, purpose, challenge]
  );
}

/**
 * Take back a challenge. Deleting as it reads is what makes it single-use.
 *
 * @param sessionId - The caller's session.
 * @param purpose - What it was for.
 * @returns The challenge, or `null` when missing or expired.
 */
async function takeChallenge(sessionId: string, purpose: Purpose): Promise<string | null> {
  const taken = await db.query<{ challenge: string; live: boolean }>(
    `DELETE FROM auth_challenges WHERE session_id = $1 AND purpose = $2
     RETURNING challenge, expires_at > now() AS live`,
    [sessionId, purpose]
  );
  return taken.rows[0]?.live ? taken.rows[0].challenge : null;
}

/**
 * Load a user's credentials.
 *
 * @param userId - Whose account.
 * @returns Their credential rows.
 */
async function credentialsOf(userId: string): Promise<CredentialRow[]> {
  const result = await db.query<CredentialRow>(
    'SELECT id, credential_id, public_key, counter, transports FROM auth_passkeys WHERE user_id = $1',
    [userId]
  );
  return result.rows;
}

/**
 * Begin adding a passkey.
 *
 * @param session - The caller.
 * @returns Options for the browser.
 */
export async function startPasskeyRegistration(
  session: UserSession
): Promise<PublicKeyCredentialCreationOptionsJSON> {
  const existing = await credentialsOf(session.userId);
  const options = await generateRegistrationOptions({
    rpName: 'RebelShops',
    rpID: relyingPartyId(),
    userName: session.email,
    userDisplayName: `${session.firstName} ${session.lastName}`.trim() || session.email,
    userID: new Uint8Array(Buffer.from(session.userId)),
    attestationType: 'none',
    excludeCredentials: existing.map((row) => ({ id: row.credential_id, transports: row.transports })),
    // A PIN or biometric, not just a touch: an unlocked laptop on a desk must not be enough.
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
  });
  await saveChallenge(session.sessionId, 'register', options.challenge);
  return options;
}

/**
 * Finish adding a passkey.
 *
 * @param session - The caller.
 * @param response - The browser's answer.
 * @param name - What the owner calls it.
 * @returns Whether it was stored.
 */
export async function finishPasskeyRegistration(
  session: UserSession,
  response: RegistrationResponseJSON,
  name: string
): Promise<boolean> {
  const challenge = await takeChallenge(session.sessionId, 'register');
  if (!challenge) return false;

  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: getAuthOrigin(),
    expectedRPID: relyingPartyId(),
    requireUserVerification: true,
  }).catch(() => null);
  if (!result?.verified) return false;

  const { credential } = result.registrationInfo;
  const stored = await db.query(
    `INSERT INTO auth_passkeys (user_id, credential_id, public_key, counter, transports, name)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (credential_id) DO NOTHING RETURNING id`,
    [
      session.userId,
      credential.id,
      Buffer.from(credential.publicKey),
      credential.counter,
      credential.transports ?? [],
      name,
    ]
  );
  return stored.rows.length > 0;
}

/**
 * Begin a passkey check.
 *
 * @param session - The caller.
 * @returns Options for the browser, or `null` when they have no passkey.
 */
export async function startPasskeyVerification(
  session: UserSession
): Promise<PublicKeyCredentialRequestOptionsJSON | null> {
  const credentials = await credentialsOf(session.userId);
  if (credentials.length === 0) return null;

  const options = await generateAuthenticationOptions({
    rpID: relyingPartyId(),
    allowCredentials: credentials.map((row) => ({ id: row.credential_id, transports: row.transports })),
    userVerification: 'required',
  });
  await saveChallenge(session.sessionId, 'verify', options.challenge);
  return options;
}

/**
 * Finish a passkey check.
 *
 * @param session - The caller.
 * @param response - The browser's answer.
 * @returns Whether the owner of one of this account's passkeys just approved.
 */
export async function finishPasskeyVerification(
  session: UserSession,
  response: AuthenticationResponseJSON
): Promise<boolean> {
  const challenge = await takeChallenge(session.sessionId, 'verify');
  if (!challenge) return false;

  // Matched within this user's own credentials, so someone else's passkey is simply not found.
  const credential = (await credentialsOf(session.userId)).find((row) => row.credential_id === response.id);
  if (!credential) return false;

  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: getAuthOrigin(),
    expectedRPID: relyingPartyId(),
    requireUserVerification: true,
    credential: {
      id: credential.credential_id,
      publicKey: new Uint8Array(credential.public_key),
      counter: Number(credential.counter),
      transports: credential.transports,
    },
  }).catch(() => null);
  if (!result?.verified) return false;

  await db.query('UPDATE auth_passkeys SET counter = $2, last_used_at = now() WHERE id = $1', [
    credential.id,
    result.authenticationInfo.newCounter,
  ]);
  return true;
}

/**
 * List a user's passkeys.
 *
 * @param userId - Whose account.
 * @returns Display details, oldest first.
 */
export async function listPasskeys(userId: string): Promise<PasskeySummary[]> {
  const result = await db.query<{ id: string; name: string; created_at: Date; last_used_at: Date | null }>(
    'SELECT id, name, created_at, last_used_at FROM auth_passkeys WHERE user_id = $1 ORDER BY created_at',
    [userId]
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    createdAt: new Date(row.created_at).toISOString(),
    lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
  }));
}

/**
 * Remove a passkey.
 *
 * @param userId - Whose account.
 * @param id - The passkey's row id.
 * @returns Whether it existed on this account.
 */
export async function removePasskey(userId: string, id: string): Promise<boolean> {
  const removed = await db.query(
    'DELETE FROM auth_passkeys WHERE id::text = $1 AND user_id = $2 RETURNING id',
    [id, userId]
  );
  return removed.rows.length > 0;
}
