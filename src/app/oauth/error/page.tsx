import { notFound, redirect } from 'next/navigation';
import { Button } from '@/components/ui';
import { appError } from '@/lib/auth/oauth/errors';
import { mcpAccess } from '@/lib/mcp/access';
import { Explanation } from '../Explanation';

export const dynamic = 'force-dynamic';

interface OAuthErrorPageProps {
  searchParams: Promise<{ error?: string | string[] }>;
}

/**
 * `/oauth/error`: why an app could not connect.
 *
 * Only the code is read, and only to pick from our own sentences. The library also sends a description,
 * which anyone could write into a link.
 *
 * @param props - {@link OAuthErrorPageProps}
 * @returns The explanation. A failed Google sign-in lands here too, and goes on to `/login`.
 */
export default async function OAuthErrorPage({ searchParams }: OAuthErrorPageProps): Promise<React.ReactElement> {
  const { error } = await searchParams;
  const problem = appError(error);
  if (!problem) redirect('/login?error=sign_in_failed');
  if ((await mcpAccess()) === 'off') notFound();

  return (
    <Explanation title={problem.title} body={problem.body}>
      <Button href="/admin" variant="secondary" fullWidth>
        Go to your store
      </Button>
    </Explanation>
  );
}
