import type { TransferSummary } from '@easysend/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { StatusText } from '@/components/common/StatusText';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatBytes, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CopyLinkIcon } from './actions/CopyLinkIcon';
import { TransferActionsMenu } from './actions/TransferActionsMenu';
import { ExpiryText } from './ExpiryText';
import { downloadsText, transferTitle } from './list-utils';
import { useTransferOrigin } from './useTransferOrigin';

/** Transfers from `lg` up (own list and, with `showOwner`, the admin list). */
export function TransferTable({
  transfers,
  fallbackTitle,
  showOwner = false,
  label,
}: {
  transfers: readonly (TransferSummary & { ownerEmail?: string })[];
  fallbackTitle: string;
  showOwner?: boolean;
  label: string;
}) {
  const { t, i18n } = useTranslation();
  const origin = useTransferOrigin();
  const locale = i18n.language;
  return (
    <Table aria-label={label}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead>{t('transfers.list.columns.transfer')}</TableHead>
          {showOwner ? <TableHead>{t('admin.transfers.columns.owner')}</TableHead> : null}
          <TableHead>{t('transfers.list.columns.status')}</TableHead>
          <TableHead className="text-right">{t('transfers.list.columns.size')}</TableHead>
          <TableHead className="hidden text-right xl:table-cell">
            {t('transfers.list.columns.files')}
          </TableHead>
          <TableHead className="text-right">{t('transfers.list.columns.downloads')}</TableHead>
          <TableHead className="hidden xl:table-cell">
            {t('transfers.list.columns.created')}
          </TableHead>
          <TableHead>
            <span className="sr-only">{t('transfers.list.columns.actions')}</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {transfers.map((transfer) => {
          const title = transferTitle(transfer, fallbackTitle);
          const muted = transfer.status !== 'active' && transfer.status !== 'uploading';
          return (
            <TableRow key={transfer.id} className={cn(muted && 'text-muted-foreground')}>
              <TableCell className="w-full max-w-0 min-w-48 whitespace-normal">
                <Link
                  to={`/transfers/${transfer.id}`}
                  className="block font-semibold break-words underline-offset-4 hover:underline"
                >
                  {title}
                </Link>
                <span className="text-muted-foreground block text-sm break-words">
                  {origin(transfer) ?? t(`transfers.mode.${transfer.mode}`)}
                  {transfer.hasPassword ? ` · ${t('transfers.list.withPassword')}` : ''}
                </span>
              </TableCell>
              {showOwner ? (
                <TableCell className="max-w-52 min-w-36 break-all whitespace-normal">
                  {transfer.ownerEmail}
                </TableCell>
              ) : null}
              <TableCell>
                <StatusText status={transfer.status} />
                <span className="text-muted-foreground block pl-4 text-sm">
                  <ExpiryText status={transfer.status} expiresAt={transfer.expiresAt} alone />
                </span>
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatBytes(transfer.totalBytes, locale)}
              </TableCell>
              <TableCell className="hidden text-right tabular-nums xl:table-cell">
                {transfer.fileCount}
              </TableCell>
              <TableCell className="text-right tabular-nums">{downloadsText(transfer)}</TableCell>
              <TableCell className="text-muted-foreground hidden xl:table-cell">
                {formatDateTime(transfer.createdAt, locale)}
              </TableCell>
              <TableCell>
                <span className="flex justify-end">
                  {transfer.status === 'active' && transfer.shareUrl ? (
                    <CopyLinkIcon url={transfer.shareUrl} title={title} />
                  ) : null}
                  <TransferActionsMenu transfer={transfer} fallbackTitle={fallbackTitle} />
                </span>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
