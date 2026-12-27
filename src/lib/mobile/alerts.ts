/** Which alerts someone gets on their phone, and which phones get them. */

import { db } from '@/lib/database/connection';
import { getApnsConfig, type ApnsEnvironment } from '@/lib/push/apns';

/** The alert settings screen. */
export interface AlertSettings {
  stores: { id: string; name: string; logoUrl: string | null; on: boolean }[];
  orderProblems: boolean;
  showDetails: boolean;
  /** False when this server has no Apple push key, so nothing can arrive whatever is switched on. */
  available: boolean;
}

/** A change to one or more settings. */
export interface AlertChange {
  store?: { id: string; on: boolean };
  orderProblems?: boolean;
  showDetails?: boolean;
}

/**
 * Read someone's alert settings.
 *
 * @param userId - The signed-in user.
 * @returns Every store they own, on unless they turned it off.
 */
export async function getAlertSettings(userId: string): Promise<AlertSettings> {
  const [stores, preferences] = await Promise.all([
    db.query<{ id: string; name: string; logoUrl: string | null; on: boolean }>(
      `SELECT s.id, s.store_name AS name, s.logo_url AS "logoUrl", m.store_id IS NULL AS on
         FROM stores s LEFT JOIN push_muted_stores m ON m.store_id = s.id AND m.user_id = $1
        WHERE s.owner_id = $1 ORDER BY s.created_at, s.id`,
      [userId]
    ),
    db.query<{ order_problems: boolean; show_details: boolean }>(
      'SELECT order_problems, show_details FROM push_preferences WHERE user_id = $1',
      [userId]
    ),
  ]);
  return {
    stores: stores.rows,
    orderProblems: preferences.rows[0]?.order_problems ?? true,
    showDetails: preferences.rows[0]?.show_details ?? true,
    available: getApnsConfig() !== null,
  };
}

/**
 * Change someone's alert settings.
 *
 * @param userId - The signed-in user.
 * @param change - What to change. Anything left out stays as it is.
 * @returns Nothing. A store they do not own is ignored by the query itself.
 */
export async function updateAlertSettings(userId: string, change: AlertChange): Promise<void> {
  if (change.store) {
    await db.query(
      change.store.on
        ? 'DELETE FROM push_muted_stores WHERE user_id = $1 AND store_id::text = $2'
        : `INSERT INTO push_muted_stores (user_id, store_id)
           SELECT $1, id FROM stores WHERE id::text = $2 AND owner_id = $1 ON CONFLICT DO NOTHING`,
      [userId, change.store.id]
    );
  }
  if (change.orderProblems !== undefined || change.showDetails !== undefined) {
    await db.query(
      `INSERT INTO push_preferences AS p (user_id, order_problems, show_details)
       VALUES ($1, COALESCE($2, TRUE), COALESCE($3, TRUE))
       ON CONFLICT (user_id) DO UPDATE
          SET order_problems = COALESCE($2, p.order_problems),
              show_details   = COALESCE($3, p.show_details),
              updated_at     = now()`,
      [userId, change.orderProblems ?? null, change.showDetails ?? null]
    );
  }
}

/**
 * Send this session's alerts to a phone.
 *
 * @param userId - The signed-in user.
 * @param sessionId - The session on that phone. Ending it removes the phone.
 * @param token - Apple's token for the phone, in hex.
 * @param environment - Which of Apple's services issued it.
 * @returns Nothing.
 */
export async function registerDevice(
  userId: string,
  sessionId: string,
  token: string,
  environment: ApnsEnvironment
): Promise<void> {
  await db.transaction(async (client) => {
    // Apple can change a phone's token. Keeping the old one too would deliver twice for a while.
    await client.query('DELETE FROM push_devices WHERE session_id = $1 AND token <> $2', [sessionId, token]);
    // The token is the phone, so whoever signed in there last is who it belongs to.
    await client.query(
      `INSERT INTO push_devices (user_id, session_id, token, environment) VALUES ($1, $2, $3, $4)
       ON CONFLICT (token) DO UPDATE
          SET user_id = EXCLUDED.user_id, session_id = EXCLUDED.session_id,
              environment = EXCLUDED.environment, updated_at = now()`,
      [userId, sessionId, token, environment]
    );
  });
}
