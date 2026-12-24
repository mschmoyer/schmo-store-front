'use client';

import React, { createContext, useContext } from 'react';

const ViewScopeContext = createContext<string | null>(null);

/** Props for {@link ViewScopeProvider}. */
export interface ViewScopeProviderProps {
  /** Who and where, such as `<user id>:<store id>`. Ids only; this ends up in a storage key. */
  scope: string;
  children: React.ReactNode;
}

/**
 * Says whose view settings the screens below read and write.
 *
 * Two people sharing a browser, or one person with two stores, must not inherit each other's filters.
 * The scope is also the `key`, so a change of account starts the screens afresh rather than carrying
 * what they hold in memory across.
 *
 * Render it only once the session is known. Screens under it read storage on their first render, which
 * is safe because the server never renders them.
 *
 * @param props - {@link ViewScopeProviderProps}
 * @returns The provider.
 */
export function ViewScopeProvider({ scope, children }: ViewScopeProviderProps): React.ReactElement {
  return (
    <ViewScopeContext.Provider key={scope} value={scope}>
      {children}
    </ViewScopeContext.Provider>
  );
}

/**
 * Whose settings to use.
 *
 * @returns The scope, or null outside a provider, where nothing is remembered.
 */
export function useViewScope(): string | null {
  return useContext(ViewScopeContext);
}
