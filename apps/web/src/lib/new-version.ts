/**
 * After an update of the server the page goes on with the old build until it is loaded again. In
 * the installed site and in the Android app there is no reload button, so the page finds out by
 * itself: it compares the build files named by `index.html` (served with no-cache) with its own.
 */
const BUILD_FILES = 'script[src^="/assets/"], link[rel="stylesheet"][href^="/assets/"]';
const KEY = 'easysend-new-version';

/** The hashed files of the build; empty in development, where nothing is ever new. */
export function buildFiles(page: Document): string {
  return [...page.querySelectorAll(BUILD_FILES)]
    .map((el) => el.getAttribute('src') ?? el.getAttribute('href'))
    .sort()
    .join(' ');
}

/**
 * Returns a function that reloads the page if the server has another build. `current` must be read
 * at the start: lazy routes add their own style sheets to the document.
 */
export function createVersionCheck(current: string, reload: () => void) {
  let running: Promise<string | null> | null = null;

  const readServer = async (): Promise<string | null> => {
    try {
      const response = await fetch('/index.html', { cache: 'no-cache' });
      if (!response.ok) return null;
      return buildFiles(new DOMParser().parseFromString(await response.text(), 'text/html'));
    } catch {
      return null; // No network, or the server is restarting: the page stays as it is.
    }
  };

  /** `isSafe` is asked when the answer is there: the user may have done something meanwhile. */
  return async (isSafe: () => boolean = () => true): Promise<void> => {
    if (!current) return;
    running ??= readServer().finally(() => {
      running = null;
    });
    const latest = await running;
    if (!latest || latest === current || !isSafe()) return;
    try {
      // One try for each build: an old copy of the page kept by a proxy must not cause a loop.
      if (window.sessionStorage.getItem(KEY) === latest) return;
      window.sessionStorage.setItem(KEY, latest);
    } catch {
      return;
    }
    reload();
  };
}

export const reloadIfNewVersion = createVersionCheck(buildFiles(document), () =>
  window.location.reload(),
);
