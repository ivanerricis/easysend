import { SEARCH_MAX_LENGTH } from '@easysend/shared';
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

/** Reads/writes list filters in the URL. Changing any key except `page` resets the page. */
export function useUrlState() {
  const [params, setParams] = useSearchParams();
  const update = useCallback(
    (patch: Record<string, string | undefined>) => {
      setParams(
        (previous) => {
          const next = new URLSearchParams(previous);
          for (const [key, value] of Object.entries(patch)) {
            if (value === undefined || value === '') next.delete(key);
            else next.set(key, value);
          }
          if (!('page' in patch)) next.delete('page');
          return next;
        },
        // Only another page of the list starts from the top again.
        { replace: true, preventScrollReset: !('page' in patch) },
      );
    },
    [setParams],
  );
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  return { params, update, page };
}

/** The search text in the URL, cut to what the API accepts. */
export const readSearch = (params: URLSearchParams): string =>
  (params.get('q') ?? '').trim().slice(0, SEARCH_MAX_LENGTH).trim();

/**
 * Goes to the last page that exists when the current one is past the end, e.g. after deleting its
 * only item. Returns true meanwhile: show the list as loading, not as empty.
 */
export function useLastPageFallback(
  list: {
    data?: { items: readonly unknown[]; total: number; pageSize: number };
    isPlaceholderData: boolean;
  },
  page: number,
  update: (patch: Record<string, string | undefined>) => void,
): boolean {
  const { data, isPlaceholderData } = list;
  const lastPage = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const empty = data !== undefined && data.items.length === 0 && data.total > 0;
  const beyond = empty && !isPlaceholderData && page > lastPage;
  useEffect(() => {
    if (beyond) update({ page: String(lastPage) });
  }, [beyond, lastPage, update]);
  return beyond || (empty && isPlaceholderData);
}

/** Value that follows `value` after `delay` ms without changes. */
export function useDebouncedValue<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

/**
 * Search box bound to the `q` URL param: the URL (and so the list query) changes only after
 * typing stops, and the box follows back/forward navigation without rewriting what is being typed.
 */
export function useUrlSearch(
  q: string,
  update: (patch: Record<string, string | undefined>) => void,
) {
  const [search, setSearch] = useState(q);
  const [syncedQ, setSyncedQ] = useState(q);
  if (q !== syncedQ) {
    setSyncedQ(q);
    if (q !== search.trim()) setSearch(q);
  }
  const debounced = useDebouncedValue(search.trim());
  useEffect(() => {
    if (debounced !== q) update({ q: debounced });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only react to the typed value
  }, [debounced]);
  return [search, setSearch] as const;
}
