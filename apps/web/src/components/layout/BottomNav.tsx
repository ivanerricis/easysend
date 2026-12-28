import { Menu } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { cn } from '@/lib/utils';
import { MAIN_NAV, MORE_PATH, isActivePath, isMoreActive } from './nav';
import { useTabSwipe } from './useTabSwipe';

/** Main navigation on phones: fixed to the bottom, clear of the home indicator. */
export function BottomNav() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  useTabSwipe();
  const items = [
    ...MAIN_NAV.map((item) => ({ ...item, active: isActivePath(pathname, item.to) })),
    { to: MORE_PATH, labelKey: 'common.nav.more', icon: Menu, active: isMoreActive(pathname) },
  ];
  return (
    <nav
      aria-label={t('common.nav.main')}
      data-bottom-nav
      className="bg-background fixed inset-x-0 bottom-0 z-30 border-t pb-[env(safe-area-inset-bottom)]"
    >
      <ul className="grid grid-cols-4">
        {items.map((item) => (
          <li key={item.to}>
            <Link
              to={item.to}
              aria-current={item.active ? 'page' : undefined}
              className={cn(
                'relative flex h-16 flex-col items-center justify-center gap-1 text-xs outline-offset-[-4px]',
                item.active
                  ? 'text-foreground before:bg-accent font-semibold before:absolute before:inset-x-5 before:-top-px before:h-[3px]'
                  : 'text-muted-foreground',
              )}
            >
              <item.icon aria-hidden="true" className="size-5.5" />
              {t(item.labelKey)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
