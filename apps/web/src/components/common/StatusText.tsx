import type { TransferStatus } from '@easysend/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

/** Status as a word with a small square: filled while something can still happen, empty after. */
export function StatusText({
  status,
  children,
  className,
}: {
  status: TransferStatus;
  /** Text on the same line, e.g. the expiry. */
  children?: ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  const live = status === 'active' || status === 'uploading';
  return (
    <span className={className}>
      <span
        aria-hidden="true"
        className={cn(
          'mr-2 inline-block size-2 rounded-xs',
          status === 'active' ? 'bg-accent' : live ? 'bg-foreground' : 'border-input border',
        )}
      />
      <span className={live ? 'font-medium' : undefined}>{t(`common.status.${status}`)}</span>
      {children}
    </span>
  );
}
