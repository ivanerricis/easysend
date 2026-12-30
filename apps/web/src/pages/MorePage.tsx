import {
  ArrowUpCircle,
  ChevronDown,
  ChevronRight,
  Languages,
  LogOut,
  Server,
  Settings,
  Smartphone,
  SunMoon,
  User as UserIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router';
import { useSession } from '@/app/providers/SessionProvider';
import { LOCALE_NAMES, LocaleRadioGroup } from '@/components/LocaleRadioGroup';
import { ThemeRadioGroup } from '@/components/ThemeRadioGroup';
import { ExternalLink } from '@/components/common/ExternalLink';
import { PageHeader } from '@/components/common/PageHeader';
import { MyQuotaMeter } from '@/components/common/QuotaMeter';
import { ADMIN_NAV, SETTINGS_NAV } from '@/components/layout/nav';
import { usePhoneShell } from '@/components/layout/shell-context';
import { useLogout } from '@/components/layout/useLogout';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useAppUpdate } from '@/hooks/use-app-update';
import { useUpdateStatus } from '@/hooks/use-update-status';
import { useLocale } from '@/i18n/LocaleProvider';
import { APP_DOWNLOAD_URL, appUpdateAvailable, nativeApp } from '@/lib/native-app';
import { cn } from '@/lib/utils';
import { useTheme } from '@/theme/theme-context';

const ROW = 'flex min-h-13 w-full items-center gap-3 border-b py-2 text-left text-base';
const ICON = 'size-5 shrink-0';

function LinkRow({ to, icon: Icon, children }: { to: string; icon: LucideIcon; children: string }) {
  return (
    <li>
      <Link to={to} className={ROW}>
        <Icon aria-hidden="true" className={ICON} />
        <span className="min-w-0 flex-1">{children}</span>
        <ChevronRight aria-hidden="true" className="text-muted-foreground size-4.5 shrink-0" />
      </Link>
    </li>
  );
}

/** Row that shows the current choice and opens the others in a menu. */
function ChoiceRow({
  icon: Icon,
  label,
  value,
  children,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  children: ReactNode;
}) {
  return (
    <li>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className={ROW}>
            <Icon aria-hidden="true" className={ICON} />
            <span className="min-w-0 flex-1">{label}</span>
            <span className="text-muted-foreground text-sm">{value}</span>
            <ChevronDown aria-hidden="true" className="text-muted-foreground size-4.5 shrink-0" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          {children}
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

/** A newer app: it installs it by itself, or an old one opens the page to download it. */
function AppUpdateRow() {
  const { t } = useTranslation();
  const update = useAppUpdate();
  const arrow = (
    <ChevronRight aria-hidden="true" className="text-muted-foreground size-4.5 shrink-0" />
  );
  if (!update) {
    return (
      <li>
        <a href={APP_DOWNLOAD_URL} target="_blank" rel="noreferrer" className={ROW}>
          <Smartphone aria-hidden="true" className={ICON} />
          <span className="min-w-0 flex-1">{t('common.appUpdate.title')}</span>
          <span className="sr-only">({t('common.opensInNewTab')})</span>
          {arrow}
        </a>
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        className={ROW}
        onClick={update.start}
        disabled={update.pending}
        aria-busy={update.pending}
      >
        <Smartphone aria-hidden="true" className={ICON} />
        <span className="min-w-0 flex-1">
          {t(update.pending ? 'common.appUpdate.updating' : 'common.appUpdate.update')}
        </span>
        {arrow}
      </button>
      {update.problem ? (
        <div className="space-y-2 border-b py-3 text-sm">
          <p role="alert">{t(`common.appUpdate.problem.${update.problem}`)}</p>
          <ExternalLink href={APP_DOWNLOAD_URL}>{t('common.appUpdate.download')}</ExternalLink>
        </div>
      ) : null}
    </li>
  );
}

/** Tab "More" of the phone navigation: account, preferences, admin pages and logout. */
export default function MorePage() {
  const { t } = useTranslation();
  const phone = usePhoneShell();
  const { user, isAdmin } = useSession();
  const { data: update } = useUpdateStatus(isAdmin && phone);
  const { theme, source } = useTheme();
  const { locale } = useLocale();
  const logout = useLogout();
  const app = nativeApp();

  // From `md` up the sidebar holds all of this (e.g. a tablet turned to landscape).
  if (!phone) return <Navigate to="/" replace />;
  if (!user) return null;

  return (
    <>
      <PageHeader title={t('common.nav.more')} />
      <ul className="-mt-2">
        <li>
          <Link to="/profile" className={ROW}>
            <span className="bg-muted flex size-10 rounded-md shrink-0 items-center justify-center">
              <UserIcon aria-hidden="true" className="size-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold break-words">
                {user.displayName ?? t('common.nav.profile')}
              </span>
              <span className="text-muted-foreground block text-sm break-all">{user.email}</span>
            </span>
            <ChevronRight aria-hidden="true" className="text-muted-foreground size-4.5 shrink-0" />
          </Link>
        </li>
        <li className="border-b py-4 empty:hidden">
          <MyQuotaMeter />
        </li>
        {isAdmin && update?.updateAvailable && update.latestVersion ? (
          <li>
            <Link to="/admin/settings/updates" className={ROW}>
              <ArrowUpCircle aria-hidden="true" className={ICON} />
              <span className="min-w-0 flex-1">{t('common.updateNotice.label')}</span>
              <span className="font-mono text-sm">{update.latestVersion}</span>
              <ChevronRight
                aria-hidden="true"
                className="text-muted-foreground size-4.5 shrink-0"
              />
            </Link>
          </li>
        ) : null}
        {appUpdateAvailable() ? <AppUpdateRow /> : null}
        <ChoiceRow
          icon={SunMoon}
          label={t('common.userMenu.theme')}
          value={t(`common.theme.${source === 'instance' ? 'instance' : theme}`)}
        >
          <ThemeRadioGroup />
        </ChoiceRow>
        <ChoiceRow
          icon={Languages}
          label={t('common.userMenu.language')}
          value={LOCALE_NAMES[locale]}
        >
          <LocaleRadioGroup />
        </ChoiceRow>
      </ul>

      {isAdmin ? (
        <section aria-labelledby="more-admin" className="mt-6">
          <h2 id="more-admin" className="text-base font-semibold">
            {t('common.nav.admin')}
          </h2>
          <ul>
            {ADMIN_NAV.map((item) => (
              <LinkRow key={item.to} to={item.to} icon={item.icon}>
                {t(item.labelKey)}
              </LinkRow>
            ))}
            <li>
              <Collapsible className="group/collapsible">
                <CollapsibleTrigger asChild>
                  <button type="button" className={ROW}>
                    <Settings aria-hidden="true" className={ICON} />
                    <span className="min-w-0 flex-1">{t('common.nav.settings')}</span>
                    <ChevronDown
                      aria-hidden="true"
                      className="text-muted-foreground size-4.5 shrink-0 transition-transform group-data-[state=open]/collapsible:rotate-180 motion-reduce:transition-none"
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ul>
                    {SETTINGS_NAV.map((item) => (
                      <li key={item.to}>
                        <Link to={item.to} className={`${ROW} pl-8`}>
                          <span className="min-w-0 flex-1">{t(item.labelKey)}</span>
                          <ChevronRight
                            aria-hidden="true"
                            className="text-muted-foreground size-4.5 shrink-0"
                          />
                        </Link>
                      </li>
                    ))}
                  </ul>
                </CollapsibleContent>
              </Collapsible>
            </li>
          </ul>
        </section>
      ) : null}

      {app ? (
        <button
          type="button"
          className={cn(ROW, 'mt-6')}
          onClick={() => app.send({ type: 'changeServer' })}
        >
          <Server aria-hidden="true" className={ICON} />
          {t('common.actions.changeServer')}
        </button>
      ) : null}

      <button
        type="button"
        className={cn(
          'flex min-h-13 w-full items-center gap-3 text-left text-base',
          !app && 'mt-6',
        )}
        onClick={() => void logout()}
      >
        <LogOut aria-hidden="true" className={ICON} />
        {t('common.userMenu.logout')}
      </button>
    </>
  );
}
