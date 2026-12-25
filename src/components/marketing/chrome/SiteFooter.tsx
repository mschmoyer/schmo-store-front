import * as React from 'react';
import { docsArePublic } from '@/components/docs/access';
import { SiteFooterContent } from './SiteFooterContent';

/**
 * The site footer, with a link to the docs once they are public.
 *
 * Read while the page is built, because most marketing pages are static. `PATCH /api/platform/flags`
 * rebuilds them when the switch changes.
 *
 * @returns The site footer.
 */
export async function SiteFooter(): Promise<React.JSX.Element> {
  return <SiteFooterContent docs={await docsArePublic()} />;
}

export default SiteFooter;
