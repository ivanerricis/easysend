import { ExternalLink as ExternalLinkIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { textLinkClass } from './link-class';

/** Link to another site: new tab, `noopener`, and the new tab is announced and shown by an icon. */
export function ExternalLink({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(textLinkClass, className)}
    >
      {children}
      <span className="sr-only"> ({t('common.opensInNewTab')})</span>
      <ExternalLinkIcon aria-hidden="true" className="size-4 shrink-0" />
    </a>
  );
}
