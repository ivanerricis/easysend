import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { TAB_PATHS } from './nav';

const MIN_DISTANCE_PX = 60;
/** Mostly horizontal: anything steeper is somebody scrolling the page. */
const MIN_RATIO = 2;

/** Things that answer to a horizontal drag themselves. */
const OWN_GESTURE =
  '[data-sonner-toast], [data-slot="slider"], [data-radix-popper-content-wrapper], [role="dialog"]';

function scrollsSideways(target: Element): boolean {
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) {
      return true;
    }
  }
  return false;
}

function canSwipe(target: Element): boolean {
  return (
    // A dialog, a sheet or a menu is open.
    !document.body.hasAttribute('data-scroll-locked') &&
    !target.closest(OWN_GESTURE) &&
    // Moving the cursor in the field in use.
    !(target === document.activeElement && target.matches('input, textarea')) &&
    // Chosen files are lost with the page: too much for a gesture made by mistake.
    !document.querySelector('[data-keep-page="files"]') &&
    // Zoomed in, a drag moves around the page.
    (window.visualViewport?.scale ?? 1) <= 1.01 &&
    !scrollsSideways(target)
  );
}

/**
 * Swipe left or right anywhere on the screen to go to the next or previous tab of the bottom bar.
 * Only on the pages of the tabs; the bar stays the way that needs no gesture (WCAG 2.5.1).
 */
export function useTabSwipe(): void {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // A ref: a swipe that starts while the page of the one before is still coming must count too.
  const current = useRef(pathname);
  useEffect(() => {
    current.current = pathname;
  }, [pathname]);

  useEffect(() => {
    let start: { x: number; y: number } | null = null;

    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      const ok =
        event.touches.length === 1 &&
        touch !== undefined &&
        event.target instanceof Element &&
        canSwipe(event.target);
      start = ok ? { x: touch.clientX, y: touch.clientY } : null;
    };
    const onEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      const from = start;
      start = null;
      const index = TAB_PATHS.indexOf(current.current);
      if (!from || !touch || index === -1) return;
      const dx = touch.clientX - from.x;
      const dy = touch.clientY - from.y;
      if (Math.abs(dx) < MIN_DISTANCE_PX || Math.abs(dx) < MIN_RATIO * Math.abs(dy)) return;
      // A long press selected some text.
      if (window.getSelection()?.isCollapsed === false) return;
      const next = TAB_PATHS[dx < 0 ? index + 1 : index - 1];
      if (next === undefined) return;
      // Read by the slide in `index.css`.
      document.documentElement.dataset['swipe'] = dx < 0 ? 'next' : 'previous';
      void navigate(next, { viewTransition: true });
    };
    const onCancel = () => {
      start = null;
    };

    const options = { passive: true };
    document.addEventListener('touchstart', onStart, options);
    document.addEventListener('touchend', onEnd, options);
    document.addEventListener('touchcancel', onCancel, options);
    return () => {
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchend', onEnd);
      document.removeEventListener('touchcancel', onCancel);
    };
  }, [navigate]);
}
