import { ArrowLeft } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { TAB_PATHS, parentPage } from '@/components/layout/nav';
import { usePhoneShell } from '@/components/layout/shell-context';
import { Button } from '@/components/ui/button';
import { usePageTitle } from '@/hooks/use-page-title';
import { cn } from '@/lib/utils';

interface PageHeaderProps {
  /** Link to the list above this page; phones have an arrow in the title bar instead. */
  back?: { to: string; label: string };
  /** Line below the title, e.g. the status of a transfer. */
  subtitle?: ReactNode;
  /** Bigger title, for a page that is about one thing (download). */
  large?: boolean;
  /** Page title: rendered as the single `h1` and used for `document.title`. */
  title: string;
  description?: ReactNode;
  /** Buttons shown next to the title (wrap on narrow screens). */
  actions?: ReactNode;
  /** Replaces `actions` on phones, where one button or a short text fits. */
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
 * logged-in area on a phone it is the sticky bar at the top of the screen, with a back arrow (a
 * fragment: a wrapper would end the stickiness). The pages of the bottom bar, which already names
 * them, have no title bar: the `h1` stays for screen readers, the actions start the content.
 */
export function PageHeader({
  title,
  description,
  actions,
  phoneActions = actions,
  back,
  subtitle,
  large = false,
  hideDescriptionOnPhone,
  focusOnMount = true,
  className,
}: PageHeaderProps) {
  const ref = useRef<HTMLHeadingElement>(null);
  const location = useLocation();
  const phone = usePhoneShell();
  const { t } = useTranslation();
  usePageTitle(title);

  useEffect(() => {
    if (!focusOnMount) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return;
    ref.current?.focus({ preventScroll: true });
  }, [focusOnMount, location.key]);

  if (phone) {
    const parent = parentPage(location.pathname);
    const below = (
      <>
        {subtitle ? <p className="mb-7 text-base">{subtitle}</p> : null}
        {description && !hideDescriptionOnPhone ? (
          <p className="text-muted-foreground mb-5 text-sm">{description}</p>
        ) : null}
      </>
    );
    if (TAB_PATHS.includes(location.pathname)) {
      return (
        <>
          <h1 ref={ref} tabIndex={-1} className="sr-only">
            {title}
          </h1>
          <div className="pt-4">
            {phoneActions ? (
              <div className="mb-4 [&>[data-slot=button]]:w-full">{phoneActions}</div>
            ) : null}
          </div>
          {below}
        </>
      );
    }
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
          ) : null}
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
        {below}
      </>
    );
  }

  return (
    <div
      className={cn('mb-7 flex flex-wrap items-start justify-between gap-x-6 gap-y-3', className)}
    >
      <div className="min-w-0 flex-1">
        {back ? (
          <Link
            to={back.to}
            className="text-muted-foreground hover:text-foreground -mt-2 mb-1 inline-flex min-h-11 items-center gap-2 text-sm underline underline-offset-4"
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            {back.label}
          </Link>
        ) : null}
        <h1
          ref={ref}
          tabIndex={-1}
          className={cn(
            'leading-tight font-semibold tracking-tight break-words outline-none',
            large ? 'text-3xl' : 'text-[1.625rem]',
          )}
        >
          {title}
        </h1>
        {subtitle ? <p className="mt-2 text-[0.9375rem]">{subtitle}</p> : null}
        {description ? (
          <p className="text-muted-foreground mt-2 max-w-prose text-[0.9375rem]">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
