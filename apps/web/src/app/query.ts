import { QueryClient } from '@tanstack/react-query';
import { isApiError } from '@/lib/api/client';

/** No retry on 4xx (the answer will not change), at most one retry otherwise. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 1;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetry, refetchOnWindowFocus: false, staleTime: 15_000 },
      mutations: { retry: false },
    },
  });
}

/** Query key factory. Invalidate with a prefix, e.g. `queryKeys.transfers.all`. */
export const queryKeys = {
  session: ['session'] as const,
  publicSettings: ['public-settings'] as const,
  me: ['me'] as const,
  config: ['config'] as const,
  transfers: {
    all: ['transfers'] as const,
    list: (query?: object) => ['transfers', 'list', query ?? {}] as const,
    detail: (id: string) => ['transfers', 'detail', id] as const,
    downloads: (id: string, query?: object) => ['transfers', 'downloads', id, query ?? {}] as const,
  },
  requests: {
    all: ['requests'] as const,
    list: (query?: object) => ['requests', 'list', query ?? {}] as const,
    detail: (id: string) => ['requests', 'detail', id] as const,
  },
  admin: {
    /** Prefix of every users query (lists and details), for invalidation. */
    usersAll: ['admin', 'users'] as const,
    users: (query?: object) => ['admin', 'users', query ?? {}] as const,
    /** Prefix of the lists of every user's transfers, for invalidation. */
    transfersAll: ['admin', 'transfers'] as const,
    transfers: (query?: object) => ['admin', 'transfers', query ?? {}] as const,
    storage: ['admin', 'storage'] as const,
    storageSettings: ['admin', 'storage', 'settings'] as const,
    storageMigration: ['admin', 'storage', 'migration'] as const,
    settings: ['admin', 'settings'] as const,
    tunnel: ['admin', 'tunnel'] as const,
    updates: ['admin', 'updates'] as const,
    updateRun: ['admin', 'updates', 'run'] as const,
  },
  setup: {
    status: ['setup', 'status'] as const,
    smtp: ['setup', 'smtp'] as const,
    storage: ['setup', 'storage'] as const,
  },
  download: (token: string) => ['download', token] as const,
  submitRequest: (token: string) => ['submit-request', token] as const,
  submission: (token: string, id: string) => ['submit-request', token, 'submission', id] as const,
};

/**
 * After a transfer is created, changed or deleted: refreshes its lists and everything that counts
 * its space, also on the admin pages (they show the same transfers through other queries).
 */
export function invalidateTransferData(queryClient: QueryClient): void {
  for (const queryKey of [
    queryKeys.transfers.all,
    queryKeys.me,
    queryKeys.admin.transfersAll,
    queryKeys.admin.usersAll,
    queryKeys.admin.storage,
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

/** Queries that do not depend on who is logged in: the settings, the wizard and the public pages. */
const PUBLIC_QUERIES: readonly unknown[] = [
  queryKeys.publicSettings[0],
  queryKeys.setup.status[0],
  queryKeys.download('')[0],
  queryKeys.submitRequest('')[0],
];

/** The session is over (logout or 401): nobody is logged in and the data of the user is dropped. */
export function clearUserData(queryClient: QueryClient): void {
  queryClient.setQueryData(queryKeys.session, null);
  queryClient.removeQueries({
    predicate: ({ queryKey: [area] }) =>
      area !== queryKeys.session[0] && !PUBLIC_QUERIES.includes(area),
  });
}
