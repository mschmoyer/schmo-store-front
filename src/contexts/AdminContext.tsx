'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { AdminContext as AdminContextType, AdminUser, AdminVerifyResponse } from '@/lib/types/admin';

const AdminContext = createContext<AdminContextType | null>(null);

/** The one admin page that means something before there is a store. */
const STORELESS_PATH = '/admin/security';

/**
 * Read the signed-in merchant.
 *
 * @returns The context value.
 * @throws When used outside {@link AdminProvider}.
 */
export function useAdmin(): AdminContextType {
  const context = useContext(AdminContext);
  if (!context) {
    throw new Error('useAdmin must be used within an AdminProvider');
  }
  return context;
}

interface AdminProviderProps {
  children: React.ReactNode;
}

/**
 * Asks the server who is signed in, and holds the answer.
 *
 * The session is an httpOnly cookie, so this component never sees a credential: there is nothing
 * here, or in `localStorage`, for an injected script to steal.
 *
 * @param props - {@link AdminProviderProps}
 * @returns The provider.
 */
export function AdminProvider({ children }: AdminProviderProps): React.ReactElement {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch('/api/admin/auth/verify', { cache: 'no-store' });
        const body = (await response.json().catch(() => null)) as AdminVerifyResponse | null;
        if (!cancelled && response.ok && body?.data) setUser(body.data.user);
      } catch (error) {
        console.error('Session check failed:', error);
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const needsStore = Boolean(user && !user.storeId && pathname !== STORELESS_PATH);
  useEffect(() => {
    if (needsStore) router.replace('/create-store');
  }, [needsStore, router]);

  const logout = async (): Promise<void> => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch (error) {
      console.error('Logout failed:', error);
    }
    // A full page load, not a client navigation: it drops everything this tab was holding about the
    // store, and shows the truth if the request above failed.
    window.location.assign('/login');
  };

  return (
    <AdminContext.Provider
      value={{ user, isAuthenticated: user !== null, isLoading: isLoading || needsStore, logout }}
    >
      {children}
    </AdminContext.Provider>
  );
}
