import { useTranslation } from 'react-i18next';
import { Progress } from '@/components/ui/progress';
import { formatBytes } from '@/lib/format';

interface QuotaMeterProps {
  /** Total quota in bytes, or null when the user has none (nothing is shown). */
  quotaBytes: number | null;
  usedBytes: number;
  /** Size of the selected files, counted on top of what is already used. */
  selectedBytes: number;
}

/** Room left with the chosen files; rendered only when the user has a quota. */
export function QuotaMeter({ quotaBytes, usedBytes, selectedBytes }: QuotaMeterProps) {
  const { t, i18n } = useTranslation();
  if (quotaBytes === null) return null;
  const remaining = Math.max(0, quotaBytes - usedBytes);
  const percent =
    quotaBytes > 0 ? Math.min(100, ((usedBytes + selectedBytes) / quotaBytes) * 100) : 100;
  return (
    <div className="space-y-1.5">
      <Progress
        value={percent}
        aria-label={t('transfers.new.quotaLabel')}
        className="*:data-[slot=progress-indicator]:bg-accent h-1.5"
      />
      <p className="text-muted-foreground text-sm tabular-nums">
        {t('transfers.new.quotaRemaining', {
          remaining: formatBytes(remaining, i18n.language),
          quota: formatBytes(quotaBytes, i18n.language),
        })}
      </p>
    </div>
  );
}

/** Heading of the chosen files: how many and their total size. */
export function FilesTotal({ count, bytes }: { count: number; bytes: number }) {
  const { t, i18n } = useTranslation();
  return (
    <span className="flex items-baseline justify-between gap-3" data-testid="summary-total">
      {t('transfers.new.chosen', { count })}
      <span className="sr-only">, </span>
      <span className="text-muted-foreground text-sm font-normal tabular-nums">
        {formatBytes(bytes, i18n.language)}
      </span>
    </span>
  );
}
