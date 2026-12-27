import type { TransferSummary } from '@easysend/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ListRow } from '@/components/common/ListRow';
import { StatusText } from '@/components/common/StatusText';
import { formatBytes } from '@/lib/format';
import { CopyLinkIcon } from './actions/CopyLinkIcon';
import { TransferActionsMenu } from './actions/TransferActionsMenu';
import { ExpiryText } from './ExpiryText';
import { transferTitle } from './list-utils';
import { senderLabel } from './ReceivedFrom';

/** A transfer in the lists on phones (own transfers and, with `owner`, the admin list). */
export function TransferRow({
  transfer,
  fallbackTitle,
  owner,
}: {
  transfer: TransferSummary;
  fallbackTitle: string;
  owner?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const title = transferTitle(transfer, fallbackTitle);
  const origin =
    transfer.source === 'received'
      ? t('transfers.received.from', {
          who: senderLabel(transfer, t('transfers.received.anonymous')),
        })
      : transfer.mode === 'email'
        ? `${t('transfers.mode.email')}, ${t('common.units.recipients', { count: transfer.recipientCount })}`
        : null;
  return (
    <ListRow
      to={`/transfers/${transfer.id}`}
      title={title}
      muted={transfer.status !== 'active' && transfer.status !== 'uploading'}
      detail={
        <>
          {owner ? <span className="block break-all">{owner}</span> : null}
          {origin ? `${origin} · ` : ''}
          {t('common.units.files', { count: transfer.fileCount })} ·{' '}
          {formatBytes(transfer.totalBytes, i18n.language)}
        </>
      }
      status={
        <StatusText status={transfer.status}>
          <ExpiryText status={transfer.status} expiresAt={transfer.expiresAt} />
          {transfer.status === 'uploading' ? null : (
            <>
              {' · '}
              <span className="whitespace-nowrap">
                {transfer.maxDownloads === null
                  ? t('common.units.downloads', { count: transfer.downloadCount })
                  : t('transfers.list.downloadsOf', {
                      count: transfer.downloadCount,
                      max: transfer.maxDownloads,
                    })}
              </span>
            </>
          )}
        </StatusText>
      }
      actions={
        <>
          {transfer.status === 'active' && transfer.shareUrl ? (
            <CopyLinkIcon url={transfer.shareUrl} title={title} />
          ) : null}
          <TransferActionsMenu transfer={transfer} fallbackTitle={fallbackTitle} variant="ghost" />
        </>
      }
    />
  );
}
