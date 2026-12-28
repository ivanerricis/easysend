import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { reloadIfNewVersion } from '@/lib/new-version';

/** Anything the user does on a page can leave something that a reload would lose. */
const USER_ACTIONS = ['click', 'keydown', 'input', 'change', 'drop'] as const;

/**
 * Loads the new version of the site after an update of the server: when the user comes back to a
 * page they have not used yet, otherwise as soon as they go to another page. Forms, chosen files
 * and running uploads are never lost.
 */
export function NewVersionReload({
  check = reloadIfNewVersion,
}: {
  check?: typeof reloadIfNewVersion;
}) {
  const { pathname } = useLocation();
  const used = useRef(false);
  const first = useRef(true);

  useEffect(() => {
    // Files shared from another app arrive without any action on the page.
    const isSafe = () => !used.current && !document.querySelector('[data-keep-page]');
    const onUse = () => {
      used.current = true;
    };
    const onReturn = () => {
      if (document.visibilityState === 'visible' && isSafe()) void check(isSafe);
    };
    for (const type of USER_ACTIONS) window.addEventListener(type, onUse, true);
    document.addEventListener('visibilitychange', onReturn);
    // Two windows side by side on a computer: the page never becomes hidden.
    window.addEventListener('focus', onReturn);
    return () => {
      for (const type of USER_ACTIONS) window.removeEventListener(type, onUse, true);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, [check]);

  useEffect(() => {
    used.current = false;
    // The page was just loaded.
    if (first.current) {
      first.current = false;
      return;
    }
    void check(() => !used.current && !document.querySelector('[data-keep-page]'));
  }, [check, pathname]);

  return null;
}
