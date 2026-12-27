import { useTranslation } from 'react-i18next';
import { Progress } from '@/components/ui/progress';
import { useMe } from '@/hooks/use-me';
import { formatBytes } from '@/lib/format';
import { cn } from '@/lib/utils';

interface QuotaMeterProps {
  usedBytes: number;
  /** `null` = unlimited. */
  quotaBytes: number | null;
  className?: string;
}

/** Storage usage bar with text ("1.2 GiB of 10 GiB"); turns to a warning text above 90%. */
export function QuotaMeter({ usedBytes, quotaBytes, className }: QuotaMeterProps) {
  const { t, i18n } = useTranslation();
  const used = formatBytes(usedBytes, i18n.language);
  const percent = quotaBytes ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : null;
  const nearlyFull = percent !== null && percent >= 90;
  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex flex-wrap justify-between gap-x-3 text-xs">
        <p className="font-medium">{t('common.quota.label')}</p>
        <p className="text-muted-foreground tabular-nums">
          {quotaBytes
            ? t('common.quota.usedOf', { used, quota: formatBytes(quotaBytes, i18n.language) })
            : t('common.quota.unlimited', { used })}
        </p>
      </div>
      {percent !== null ? (
        <Progress
          value={percent}
          aria-label={t('common.quota.label')}
          aria-valuetext={`${percent}%`}
          className="h-1.5 *:data-[slot=progress-indicator]:bg-accent"
        />
      ) : null}
      {nearlyFull ? <p className="text-destructive text-xs">{t('common.quota.full')}</p> : null}
    </div>
  );
}

/** QuotaMeter fed by `GET /api/me` (shared cache with the rest of the app). */
export function MyQuotaMeter({ className }: { className?: string }) {
  const { data } = useMe();
  if (!data) return null;
  return (
    <QuotaMeter usedBytes={data.usedBytes} quotaBytes={data.quotaBytes} className={className} />
  );
}
