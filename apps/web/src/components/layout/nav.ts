import {
  ArrowLeftRight,
  HardDrive,
  Inbox,
  Library,
  Palette,
  Send,
  Users,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  labelKey: string;
  icon: LucideIcon;
}

export const MAIN_NAV: NavItem[] = [
  { to: '/', labelKey: 'common.nav.send', icon: Send },
  { to: '/transfers', labelKey: 'common.nav.transfers', icon: ArrowLeftRight },
  { to: '/requests', labelKey: 'common.nav.requests', icon: Inbox },
];

export const ADMIN_NAV: NavItem[] = [
  { to: '/admin/users', labelKey: 'common.nav.users', icon: Users },
  { to: '/admin/transfers', labelKey: 'common.nav.allTransfers', icon: Library },
  { to: '/admin/storage', labelKey: 'common.nav.storage', icon: HardDrive },
  { to: '/admin/appearance', labelKey: 'common.nav.appearance', icon: Palette },
];

export const SETTINGS_PATH = '/admin/settings';
export const SETTINGS_NAV: Omit<NavItem, 'icon'>[] = [
  { to: `${SETTINGS_PATH}/general`, labelKey: 'admin.settings.nav.general' },
  { to: `${SETTINGS_PATH}/email`, labelKey: 'admin.settings.nav.email' },
  { to: `${SETTINGS_PATH}/cloudflare`, labelKey: 'admin.settings.nav.cloudflare' },
  { to: `${SETTINGS_PATH}/updates`, labelKey: 'admin.settings.nav.updates' },
  { to: `${SETTINGS_PATH}/storage`, labelKey: 'admin.settings.nav.storage' },
];

/** Phone page that lists everything the bottom bar has no room for. */
export const MORE_PATH = '/more';

/** The pages of the bottom bar, in its order. */
export const TAB_PATHS = [...MAIN_NAV.map((item) => item.to), MORE_PATH];

export function isActivePath(current: string, to: string): boolean {
  return to === '/' ? current === '/' : current === to || current.startsWith(`${to}/`);
}

/** Pages reached from "More": they keep its tab active and go back to it. */
function isUnderMore(pathname: string): boolean {
  return isActivePath(pathname, '/profile') || isActivePath(pathname, '/admin');
}

export function isMoreActive(pathname: string): boolean {
  return isActivePath(pathname, MORE_PATH) || isUnderMore(pathname);
}

/** Parent page for the back arrow of the phone title bar; `null` on the pages with their own tab. */
export function parentPage(pathname: string): { to: string; labelKey: string } | null {
  if (isUnderMore(pathname)) return { to: MORE_PATH, labelKey: 'common.nav.more' };
  for (const item of MAIN_NAV) {
    if (item.to !== '/' && pathname.startsWith(`${item.to}/`)) return item;
  }
  return null;
}
