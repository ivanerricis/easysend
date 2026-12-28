import type { User } from '@easysend/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { clearUserData, queryKeys } from '@/app/query';
import { forgetUploads } from '@/features/upload/draft';
import { clearSharedFiles } from '@/features/upload/shared-files';
import { logout as apiLogout, getSession } from '@/lib/api/auth';
import { hasErrorCode } from '@/lib/errors';
import { nativeApp } from '@/lib/native-app';

export interface SessionContextValue {
  /** Logged-in user, or null for an anonymous visitor. */
  user: User | null;
  /** True until the first `GET /api/auth/session` answer. */
  isLoading: boolean;
  /** The server could not say who is logged in (it does not mean "nobody"). */
  error: Error | null;
  isAdmin: boolean;
  /** The user logged out here: the next login does not go back to the page they were on. */
  loggedOut: boolean;
  /** Re-reads the session from the server. */
  refresh: () => Promise<void>;
  /** Overwrites the cached user (after login, profile edits); `null` clears the session. */
  setSessionUser: (user: User | null) => void;
  /**
   * Ends the session on the server, then drops what the browser keeps about the user. Rejects, and
   * leaves everything as it is, when the server did not confirm.
   */
  logout: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/** Session state backed by the `session` query (data: `User | null`). */
export function SessionProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [loggedOut, setLoggedOut] = useState(false);
  const query = useQuery({
    queryKey: queryKeys.session,
    queryFn: async (): Promise<User | null> => {
      const data = await getSession();
      return data.authenticated ? data.user : null;
    },
    staleTime: Infinity,
    // The name, the theme or the role may have changed on another device.
    refetchOnWindowFocus: 'always',
  });

  const user = query.data ?? null;

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.session });
  }, [queryClient]);

  const setSessionUser = useCallback(
    (next: User | null) => {
      if (next) {
        setLoggedOut(false);
        queryClient.setQueryData<User | null>(queryKeys.session, next);
      } else clearUserData(queryClient);
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    // "Cancel" on the second login step also logs out: with nobody logged in, an upload of the
    // Android app that waits for the login must stay.
    const signedIn = Boolean(queryClient.getQueryData<User | null>(queryKeys.session));
    try {
      await apiLogout();
    } catch (error) {
      // The session may still be open on the server: do not pretend it is over.
      if (!hasErrorCode(error, 'UNAUTHENTICATED')) throw error;
    }
    forgetUploads();
    void clearSharedFiles();
    if (signedIn) nativeApp()?.send({ type: 'logout' });
    setLoggedOut(true);
    setSessionUser(null);
  }, [queryClient, setSessionUser]);

  const value = useMemo<SessionContextValue>(
    () => ({
      user,
      isLoading: query.isPending,
      // Only while nothing is known: a failed refresh does not change who is logged in.
      error: query.data === undefined ? query.error : null,
      isAdmin: user?.role === 'admin',
      loggedOut,
      refresh,
      setSessionUser,
      logout,
    }),
    [user, query.data, query.error, query.isPending, loggedOut, refresh, setSessionUser, logout],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used within SessionProvider');
  return value;
}
