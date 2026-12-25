import { redirect } from 'next/navigation';
import { requireDocs } from '@/components/docs/access';

export const dynamic = 'force-dynamic';

/**
 * `/docs`, which opens on the page people come for.
 *
 * @returns Never: it redirects, or is missing while the docs are.
 */
export default async function DocsIndex(): Promise<never> {
  await requireDocs();
  redirect('/docs/connect');
}
