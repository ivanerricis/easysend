import {
  ChevronRight,
  ChevronsUpDown,
  ArrowUpCircle,
  LogOut,
  Settings,
  User as UserIcon,
} from 'lucide-react';
import { Suspense, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Outlet, useLocation } from 'react-router';
import { useAppearance } from '@/app/providers/AppearanceProvider';
import { useSession } from '@/app/providers/SessionProvider';
import { MyQuotaMeter } from '@/components/common/QuotaMeter';
import { LoadingState } from '@/components/common/States';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Badge } from '@/components/ui/badge';
import { BottomNav } from '@/components/layout/BottomNav';
import {
  ADMIN_NAV,
  MAIN_NAV,
  SETTINGS_NAV,
  SETTINGS_PATH,
  isActivePath,
  type NavItem,
} from '@/components/layout/nav';
import { SkipLink } from '@/components/layout/PublicLayout';
import { PhoneShellContext } from '@/components/layout/shell-context';
import { useLogout } from '@/components/layout/useLogout';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar';
import { registerShareWorker } from '@/features/upload/shared-files';
import { useIsMobile } from '@/hooks/use-mobile';
import { useUpdateStatus } from '@/hooks/use-update-status';
import { nativeApp } from '@/lib/native-app';
import { LocaleRadioGroup } from '@/components/LocaleRadioGroup';
import { ThemeRadioGroup } from '@/components/ThemeRadioGroup';
import { useTheme } from '@/theme/theme-context';

function NavGroup({
  label,
  items,
  after,
}: {
  label?: string;
  items: NavItem[];
  after?: ReactNode;
}) {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return (
    <SidebarGroup>
      {label ? <SidebarGroupLabel>{label}</SidebarGroupLabel> : null}
      <SidebarMenu>
        {items.map((item) => {
          const active = isActivePath(pathname, item.to);
          const text = t(item.labelKey);
          return (
            <SidebarMenuItem key={item.to}>
              <SidebarMenuButton asChild isActive={active} tooltip={text}>
                <Link to={item.to} aria-current={active ? 'page' : undefined}>
                  <item.icon aria-hidden="true" />
                  <span>{text}</span>
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
        {after}
      </SidebarMenu>
    </SidebarGroup>
  );
}

/**
 * "Settings" entry of the admin menu with its four sub-pages: a collapsible submenu in the
 * expanded sidebar, a dropdown menu next to the icon when the sidebar is collapsed to icons.
 */
function SettingsNav() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  const { state } = useSidebar();
  const active = isActivePath(pathname, SETTINGS_PATH);
  const [open, setOpen] = useState(active);
  const text = t('common.nav.settings');

  // Arriving in the settings from elsewhere (e.g. the update notice) opens the submenu.
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    if (active) setOpen(true);
  }

  if (state === 'collapsed') {
    return (
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton isActive={active} tooltip={text} aria-label={text}>
              <Settings aria-hidden="true" />
              <span>{text}</span>
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="right" align="start" className="min-w-48">
            <DropdownMenuLabel>{text}</DropdownMenuLabel>
            {SETTINGS_NAV.map((item) => (
              <DropdownMenuItem key={item.to} asChild>
                <Link
                  to={item.to}
                  aria-current={isActivePath(pathname, item.to) ? 'page' : undefined}
                >
                  {t(item.labelKey)}
                </Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    );
  }

  return (
    <Collapsible asChild open={open} onOpenChange={setOpen} className="group/collapsible">
      <SidebarMenuItem>
        <CollapsibleTrigger asChild>
          <SidebarMenuButton tooltip={text}>
            <Settings aria-hidden="true" />
            <span>{text}</span>
            <ChevronRight
              aria-hidden="true"
              className="ml-auto transition-transform group-data-[state=open]/collapsible:rotate-90 motion-reduce:transition-none"
            />
          </SidebarMenuButton>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <SidebarMenuSub>
            {SETTINGS_NAV.map((item) => {
              const itemActive = isActivePath(pathname, item.to);
              return (
                <SidebarMenuSubItem key={item.to}>
                  <SidebarMenuSubButton asChild isActive={itemActive}>
                    <Link to={item.to} aria-current={itemActive ? 'page' : undefined}>
                      <span>{t(item.labelKey)}</span>
                    </Link>
                  </SidebarMenuSubButton>
                </SidebarMenuSubItem>
              );
            })}
          </SidebarMenuSub>
        </CollapsibleContent>
      </SidebarMenuItem>
    </Collapsible>
  );
}

function UserMenu() {
  const { t } = useTranslation();
  const { user } = useSession();
  const onLogout = useLogout();
  if (!user) return null;

  const name = user.displayName ?? user.email;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton
          size="lg"
          aria-label={`${t('common.userMenu.label')}: ${name}`}
          tooltip={name}
          className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
        >
          <UserIcon aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate group-data-[collapsible=icon]:hidden">
            {name}
          </span>
          <ChevronsUpDown
            aria-hidden="true"
            className="ml-auto group-data-[collapsible=icon]:hidden"
          />
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="end" className="min-w-56">
        <DropdownMenuLabel className="truncate">{user.email}</DropdownMenuLabel>
        <DropdownMenuItem asChild>
          <Link to="/profile">
            <UserIcon aria-hidden="true" />
            {t('common.userMenu.profile')}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{t('common.userMenu.theme')}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <ThemeRadioGroup />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>{t('common.userMenu.language')}</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <LocaleRadioGroup />
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void onLogout()}>
          <LogOut aria-hidden="true" />
          {t('common.userMenu.logout')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Admin-only link to the updates settings, shown when a newer release is published. */
function UpdateNotice() {
  const { t } = useTranslation();
  const { isAdmin } = useSession();
  const { data } = useUpdateStatus(isAdmin);
  if (!isAdmin || !data?.updateAvailable || !data.latestVersion) return null;
  const text = t('common.updateNotice.label');
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton asChild tooltip={`${text}: ${data.latestVersion}`}>
          {/* No aria-label: the name comes from the visible text, so it always contains it (WCAG 2.5.3). */}
          <Link to="/admin/settings/updates">
            <ArrowUpCircle aria-hidden="true" />
            <span className="min-w-0 flex-1 text-sm leading-tight whitespace-normal!">
              {text}
              <span className="sr-only">: </span>
            </span>
            <Badge variant="secondary" className="font-mono group-data-[collapsible=icon]:hidden">
              {data.latestVersion}
            </Badge>
          </Link>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

function AppSidebar() {
  const { t } = useTranslation();
  const { isAdmin } = useSession();
  const { instanceName, logoUrl, faviconUrl } = useAppearance();
  const { resolvedTheme } = useTheme();

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="flex-row items-center justify-between group-data-[collapsible=icon]:flex-col">
        <Link
          to="/"
          className="flex min-h-11 min-w-0 items-center px-2.5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
          aria-label={instanceName}
        >
          <img
            src={logoUrl(resolvedTheme)}
            alt={instanceName}
            className="h-7 w-auto max-w-full object-contain object-left group-data-[collapsible=icon]:hidden"
          />
          <img
            src={faviconUrl ?? '/favicon.svg'}
            alt=""
            aria-hidden="true"
            className="hidden size-6 object-contain group-data-[collapsible=icon]:block"
          />
        </Link>
        <SidebarTrigger className="text-muted-foreground" />
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label={t('common.nav.main')}>
          <NavGroup items={MAIN_NAV} />
          {isAdmin ? (
            <NavGroup label={t('common.nav.admin')} items={ADMIN_NAV} after={<SettingsNav />} />
          ) : null}
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <div className="px-2.5 group-data-[collapsible=icon]:hidden">
          <MyQuotaMeter />
        </div>
        <UpdateNotice />
        <SidebarMenu>
          <SidebarMenuItem>
            <UserMenu />
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

/**
 * Layout of the logged-in area. From `md` up: collapsible sidebar with its trigger, no top bar.
 * On phones: the page title is the top bar (`PageHeader`) and the navigation is a bottom bar, with
 * the rest under "More". `main#main` holds the routed page; admin entries appear only for admins.
 */
export function AppLayout({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  const { appearance } = useAppearance();
  const phone = useIsMobile();
  // Here and not at startup: guests on a download or upload link have no use for it.
  // The Android app has its own Share menu entry.
  useEffect(() => {
    if (!nativeApp()) registerShareWorker();
  }, []);

  return (
    <PhoneShellContext.Provider value={phone}>
      <SidebarProvider>
        <SkipLink />
        {phone ? null : <AppSidebar />}
        <div className="flex min-w-0 flex-1 flex-col max-md:pb-(--bottom-bars)">
          <main
            id="main"
            tabIndex={-1}
            className="mx-auto w-full max-w-[77.25rem] flex-1 px-4 pb-6 outline-none sm:px-6 md:py-8 lg:px-12"
          >
            {children ?? (
              <Suspense fallback={<LoadingState label={t('common.states.loadingPage')} />}>
                <Outlet />
              </Suspense>
            )}
          </main>
          {appearance.footer ? (
            <footer className="border-t">
              <p className="text-muted-foreground mx-auto max-w-[77.25rem] px-4 py-4 text-sm sm:px-6 lg:px-12">
                {appearance.footer}
              </p>
            </footer>
          ) : null}
        </div>
        {phone ? <BottomNav /> : null}
      </SidebarProvider>
    </PhoneShellContext.Provider>
  );
}
