import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { StepUpHost } from '@/components/auth';
import { Button } from '@/components/ui';
import { CONSENT_PATH, readAppRequest } from '@/lib/auth/oauth/request';
import { getSessionFromHeaders } from '@/lib/auth/session';
import { canUseMcp, mcpAccess } from '@/lib/mcp/access';
import { currentGrant, ownedStores } from '@/lib/mcp/connections';
import { MCP_SCOPES } from '@/lib/mcp/scopes';
import { Explanation } from '../Explanation';
import { ConsentForm } from './ConsentForm';
import styles from './Consent.module.css';

export const dynamic = 'force-dynamic';

interface ConsentPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Put a page's parameters back into the query string they came from. */
function toQuery(params: Record<string, string | string[] | undefined>): string {
  const query = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    for (const each of [value ?? []].flat()) query.append(name, each);
  }
  return query.toString();
}

/**
 * `/oauth/consent`: a merchant decides whether an app may use their store, and for what.
 *
 * @param props - {@link ConsentPageProps}; the address holds the app's request, signed by the library.
 * @returns The question, or why it cannot be asked.
 */
export default async function ConsentPage({ searchParams }: ConsentPageProps): Promise<React.ReactElement> {
  if ((await mcpAccess()) === 'off') notFound();

  const app = await readAppRequest(toQuery(await searchParams));
  if (!app) redirect('/oauth/error?error=expired');
  // Asking for nothing we have leaves nothing to say yes to.
  if (app.scopes.length === 0) redirect('/oauth/error?error=refused');

  const signIn = `/login?next=${encodeURIComponent(`${CONSENT_PATH}?${app.query}`)}`;
  const session = await getSessionFromHeaders(await headers());
  if (!session) redirect(signIn);

  const account = (
    <p className={styles.account}>
      Signed in as {session.email}. <a href={signIn}>Use a different account</a>
    </p>
  );

  if (!(await canUseMcp(session.isAdmin))) {
    return (
      <Explanation
        title="Not open to you yet"
        body="Connecting an app isn’t available on this account yet. Nothing was shared."
      >
        <Button href="/admin" variant="secondary" fullWidth>
          Go to your store
        </Button>
        {account}
      </Explanation>
    );
  }

  const stores = await ownedStores(session.userId);
  if (stores.length === 0) {
    return (
      <Explanation
        title="Create your store first"
        body="An app connects to a store, and this account doesn’t have one yet. Set yours up, then go back to the app and connect again."
      >
        {/* Not a prefetching link: this route opens the signup record, so it must wait for the click. */}
        <Button as="a" href="/api/onboarding/account" fullWidth>
          Create your store
        </Button>
        {account}
      </Explanation>
    );
  }

  const current = await currentGrant(session.userId, app.clientId);
  const held = current?.scopes ?? [];
  const justRefused = current?.justRefused ?? [];
  const lastStores = (current?.storeIds ?? []).filter((id) => stores.some((store) => store.id === id));

  return (
    <>
      <ConsentForm
        query={app.query}
        app={{ name: app.name, host: app.host, recognised: app.recognised, returnsTo: app.returnsTo }}
        permissions={app.scopes.map((scope) => ({
          scope,
          ticked: !MCP_SCOPES[scope].optIn || held.includes(scope) || justRefused.includes(scope),
          justRefused: justRefused.includes(scope),
        }))}
        losing={current?.live ? held.filter((scope) => !app.scopes.includes(scope)) : []}
        stores={stores}
        // Never more than they picked before: at first, only the store their admin opens on.
        tickedStores={lastStores.length > 0 ? lastStores : [session.storeId ?? stores[0].id]}
        connected={current?.live === true}
      />
      {account}
      <StepUpHost />
    </>
  );
}
