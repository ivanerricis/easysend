import { useSyncExternalStore } from 'react';

const MOBILE_BREAKPOINT = 768;
const LIST_BREAKPOINT = 1024;

function mediaHook(query: string): () => boolean {
  const subscribe = (onChange: () => void) => {
    if (typeof window.matchMedia !== 'function') return () => undefined;
    const mql = window.matchMedia(query);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  };
  const getSnapshot = () =>
    typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  return () => useSyncExternalStore(subscribe, getSnapshot, () => false);
}

export const useIsMobile = mediaHook(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);

/** Below this width, next to the sidebar, a table does not fit: lists show rows (`ListRow`). */
export const useRowLists = mediaHook(`(max-width: ${LIST_BREAKPOINT - 1}px)`);
