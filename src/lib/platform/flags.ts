/**
 * Features an operator can turn on and off for the whole platform, from `/platform/features`.
 *
 * For something that is built but not ready for merchants. Off until someone turns it on. A setting that
 * belongs to one store goes on the store.
 */

import { db } from '@/lib/database/connection';

/** Every switch there is. Adding one here is all it takes to show it in the console. */
export const PLATFORM_FLAGS = {
  shipstation_sign_in: {
    name: 'Connect ShipStation by signing in',
    description:
      'Merchants can sign in to ShipStation instead of pasting an API key. ShipStation has to approve our address first, and this checks that before it turns on.',
  },
  mcp_operators: {
    name: 'Claude and ChatGPT, for operators only',
    description:
      'Operators can connect their own stores to Claude and ChatGPT, to try it on the live site. Merchants see nothing.',
  },
  mcp_everyone: {
    name: 'Claude and ChatGPT, for every merchant',
    description:
      'Merchants can connect Claude and ChatGPT, and see the docs and the links to them. With this and the switch above both off, every connection stops working at once.',
  },
} as const;

/** The name of a switch. */
export type PlatformFlagKey = keyof typeof PLATFORM_FLAGS;

/** A switch as the console shows it. */
export interface PlatformFlag {
  key: PlatformFlagKey;
  name: string;
  description: string;
  enabled: boolean;
  /** ISO time it was last changed. Null when it never has been. */
  updatedAt: string | null;
}

/**
 * Whether a value names a switch.
 *
 * @param value - Anything a client sent.
 * @returns `true` for a known key.
 */
export function isPlatformFlagKey(value: unknown): value is PlatformFlagKey {
  return typeof value === 'string' && Object.hasOwn(PLATFORM_FLAGS, value);
}

/**
 * Whether a feature is on.
 *
 * @param key - The switch.
 * @returns `false` when nobody has ever turned it on.
 */
export async function isFlagOn(key: PlatformFlagKey): Promise<boolean> {
  const { rows } = await db.query<{ enabled: boolean }>('SELECT enabled FROM platform_flags WHERE key = $1', [key]);
  return rows[0]?.enabled ?? false;
}

/**
 * Every switch and where it stands.
 *
 * @returns One entry per key in {@link PLATFORM_FLAGS}.
 */
export async function listFlags(): Promise<PlatformFlag[]> {
  const { rows } = await db.query<{ key: string; enabled: boolean; updated_at: Date }>(
    'SELECT key, enabled, updated_at FROM platform_flags'
  );
  return (Object.keys(PLATFORM_FLAGS) as PlatformFlagKey[]).map((key) => {
    const row = rows.find((candidate) => candidate.key === key);
    return {
      key,
      ...PLATFORM_FLAGS[key],
      enabled: row?.enabled ?? false,
      updatedAt: row?.updated_at.toISOString() ?? null,
    };
  });
}

/**
 * Turn a feature on or off, and record who did. Neither is saved without the other.
 *
 * @param key - The switch.
 * @param enabled - Where to set it.
 * @param adminUserId - The operator, already checked by `requirePlatformAdmin`.
 */
export async function setFlag(key: PlatformFlagKey, enabled: boolean, adminUserId: string): Promise<void> {
  await db.transaction(async (client) => {
    await client.query(
      `INSERT INTO platform_flags (key, enabled, updated_by) VALUES ($1, $2, $3)
       ON CONFLICT (key) DO UPDATE SET enabled = $2, updated_by = $3, updated_at = now()`,
      [key, enabled, adminUserId]
    );
    await client.query(
      `INSERT INTO platform_admin_audit (admin_user_id, action, target_type, metadata)
       VALUES ($1, 'set_flag', 'platform_flag', $2)`,
      [adminUserId, JSON.stringify({ key, enabled })]
    );
  });
}
