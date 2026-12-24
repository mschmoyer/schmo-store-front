import { redirect } from 'next/navigation';

/**
 * `/admin/integrations/shipstation`, retired.
 *
 * It set up the removed Custom Store feed: it made up a username, password and API key that ShipStation
 * never issued, and gave out a webhook address that does not exist. ShipStation is connected on Integrations.
 *
 * @returns Never; always redirects.
 */
export default function ShipStationSettingsRedirect(): never {
  redirect('/admin/integrations');
}
