import type { TransferDetail } from '@easysend/shared';
import { CheckCircle2, Plus } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { LinkPanel } from '@/components/common/LinkPanel';
import { Button } from '@/components/ui/button';
import { useIsMobile } from '@/hooks/use-mobile';
import { formatBytes, formatDateTime } from '@/lib/format';

interface SuccessPanelProps {
  transfer: TransferDetail;
  onNew: () => void;
}

/** Shown after finalize: the link stays on screen (it is not a toast) with a short summary. */
export function SuccessPanel({ transfer, onNew }: SuccessPanelProps) {
  const { t, i18n } = useTranslation();
  const heading = useRef<HTMLHeadingElement>(null);
  const locale = i18n.language;
  const phone = useIsMobile();

  useEffect(() => {
    heading.current?.focus();
  }, []);

  const notified = transfer.recipients.filter((r) => r.notifiedAt !== null);
  const pending = transfer.recipients.length - notified.length;
  return (
    <section aria-labelledby="success-heading" className="max-w-2xl space-y-5">
      <div className="flex items-center gap-2">
        <CheckCircle2 aria-hidden="true" className="text-primary size-6 shrink-0" />
        <h2
          id="success-heading"
          ref={heading}
          tabIndex={-1}
          className="text-xl font-semibold outline-none"
        >
          {t('transfers.success.title')}
        </h2>
      </div>

      {transfer.shareUrl ? (
        <div className="space-y-2">
          <label htmlFor="share-url" className="text-sm font-medium">
            {t('transfers.success.link')}
          </label>
          <LinkPanel
            id="share-url"
            url={transfer.shareUrl}
            copyLabel={t('common.actions.copyLink')}
          />
        </div>
      ) : null}

      <dl className="border-border grid gap-x-6 gap-y-3 text-sm max-md:grid-cols-2 border-y py-4 md:grid-cols-2">
        <div>
          <dt className="text-muted-foreground">{t('transfers.success.files')}</dt>
          <dd>
            {t('common.units.files', { count: transfer.fileCount })} ·{' '}
            <span className="tabular-nums">{formatBytes(transfer.totalBytes, locale)}</span>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('transfers.success.expires')}</dt>
          <dd>
            {transfer.expiresAt === null
              ? t('common.neverExpires')
              : formatDateTime(transfer.expiresAt, locale)}
          </dd>
        </div>
        {transfer.mode === 'email' ? (
          <div className="col-span-2">
            <dt className="text-muted-foreground">{t('transfers.success.notified')}</dt>
            <dd className="break-all">
              {notified.length > 0
                ? notified.map((r) => r.email).join(', ')
                : t('transfers.success.notNotified')}
            </dd>
            {notified.length > 0 && pending > 0 ? (
              <dd className="text-muted-foreground">
                {t('transfers.success.pending', { count: pending })}
              </dd>
            ) : null}
          </div>
        ) : null}
        {transfer.hasPassword ? (
          <div>
            <dt className="text-muted-foreground">{t('transfers.detail.password')}</dt>
            <dd>{t('transfers.detail.passwordSet')}</dd>
          </div>
        ) : null}
        {transfer.maxDownloads !== null ? (
          <div>
            <dt className="text-muted-foreground">{t('transfers.detail.maxDownloads')}</dt>
            <dd className="tabular-nums">{transfer.maxDownloads}</dd>
          </div>
        ) : null}
      </dl>

      {/* On phones two equal halves with shorter texts: the full ones need two rows. */}
      <div className="flex gap-2 max-md:*:flex-1">
        <Button type="button" variant="outline" onClick={onNew}>
          <Plus aria-hidden="true" />
          {t(phone ? 'transfers.success.newShort' : 'transfers.success.newTransfer')}
        </Button>
        <Button asChild variant="outline">
          <Link to={`/transfers/${transfer.id}`}>
            {t(phone ? 'transfers.success.viewShort' : 'transfers.success.viewTransfer')}
          </Link>
        </Button>
      </div>
    </section>
  );
}
