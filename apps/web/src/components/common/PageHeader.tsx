import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { useAppearance } from '@/app/providers/AppearanceProvider';
import { parentPage } from '@/components/layout/nav';
import { usePhoneShell } from '@/components/layout/shell-context';
import { Button } from '@/components/ui/button';
import { usePageTitle } from '@/hooks/use-page-title';
import { cn } from '@/lib/utils';

interface PageHeaderProps {
  /** Page title: rendered as the single `h1` and used for `document.title`. */
  title: string;
  description?: ReactNode;
  /** Buttons shown next to the title (wrap on narrow screens). */
  actions?: ReactNode;
  /** Replaces `actions` in the title bar of phones, where one icon button or a short text fits. */
  phoneActions?: ReactNode;
  /** Leaves the description out on phones, where the page explains itself. */
  hideDescriptionOnPhone?: boolean;
  /**
   * Move focus to the `h1` when the page appears (route announcer for screen readers). Skipped
   * when something is already focused, e.g. an `autoFocus` field.
   */
  focusOnMount?: boolean;
  className?: string;
}

/**
 * Page heading: one `h1` per page, title for the tab, focus management on navigation. In the
 * logged-in area on a phone it is the sticky bar at the top of the screen, with a back arrow on the
 * pages without a tab of their own (a fragment: a wrapper would end the stickiness).
 */
export function PageHeader({
  title,
  description,
  actions,
  phoneActions = actions,
  hideDescriptionOnPhone,
  focusOnMount = true,
  className,
}: PageHeaderProps) {
  const ref = useRef<HTMLHeadingElement>(null);
  const location = useLocation();
  const phone = usePhoneShell();
  const { t } = useTranslation();
  const { faviconUrl } = useAppearance();
  usePageTitle(title);

  useEffect(() => {
    if (!focusOnMount) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    ref.current?.focus({ preventScroll: true });
  }, [focusOnMount, location.key]);

  if (phone) {
    const parent = parentPage(location.pathname);
    return (
      <>
        <div className="bg-background sticky top-0 z-20 -mx-4 mb-4 flex min-h-15 items-center gap-3 border-b px-4 py-1 sm:-mx-6 sm:px-6">
          {parent ? (
            <Button asChild variant="ghost" size="icon" className="-mr-2 -ml-3">
              <Link
                to={parent.to}
                aria-label={t('common.nav.backTo', { page: t(parent.labelKey) })}
              >
                <ArrowLeft aria-hidden="true" className="size-5.5" />
              </Link>
            </Button>
          ) : (
            <img src={faviconUrl ?? '/favicon.svg'} alt="" className="size-7 object-contain" />
          )}
          <h1
            ref={ref}
            tabIndex={-1}
            className="min-w-0 flex-1 text-xl leading-tight font-semibold tracking-tight text-balance outline-none"
          >
            {title}
          </h1>
          {phoneActions ? (
            <div className="flex shrink-0 items-center gap-1">{phoneActions}</div>
          ) : null}
        </div>
        {description && !hideDescriptionOnPhone ? (
          <p className="text-muted-foreground mb-5 text-sm">{description}</p>
        ) : null}
      </>
    );
  }

  return (
    <div
      className={cn('mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-3', className)}
    >
      <div className="min-w-0 flex-1">
        <h1 ref={ref} tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none">
          {title}
        </h1>
        {description ? (
          <p className="text-muted-foreground mt-2 max-w-prose text-sm">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
