import { PAGE_SIZE_DEFAULT, type TransferMode, type TransferSummary } from '@easysend/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link2, Mail, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { queryKeys } from '@/app/query';
import { ListFilters } from '@/components/common/ListFilters';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { StatusBadge } from '@/components/common/StatusBadge';
import { usePhoneShell } from '@/components/layout/shell-context';
import { Button } from '@/components/ui/button';
import { useLastPageFallback, useUrlSearch, useUrlState } from '@/hooks/use-url-state';
import { Pager } from '@/components/common/Pager';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { HintText } from '@/components/common/HintTooltip';
import { listTransfers } from '@/lib/api/transfers';
import { formatBytes, formatDateTime, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { ShareLinkButton } from './actions/ShareLinkButton';
import { TransferActionsMenu } from './actions/TransferActionsMenu';
import { ReceivedFrom } from './ReceivedFrom';
import { TransferRow } from './TransferRow';
import { downloadsText, readListParams, transferTitle } from './list-utils';

const STATUS_FILTERS = ['active', 'uploading', 'revoked', 'expired'] as const;

function ModeLabel({
  mode,
  link,
  title,
}: {
  mode: TransferMode;
  link?: string | null;
  title: string;
}) {
  const { t } = useTranslation();
  const Icon = mode === 'email' ? Mail : Link2;
  if (link) {
    return (
      <ShareLinkButton url={link} title={title} label={t(`transfers.mode.${mode}`)} withLinkIcon />
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <Icon aria-hidden="true" className="size-4" />
      {t(`transfers.mode.${mode}`)}
    </span>
  );
}

function Expires({ transfer }: { transfer: TransferSummary }) {
  const { t, i18n } = useTranslation();
  if (transfer.status === 'uploading') return <span aria-hidden="true">—</span>;
  if (transfer.expiresAt === null) return <span>{t('common.neverExpires')}</span>;
  const iso = new Date(transfer.expiresAt * 1000).toISOString();
  return (
    <HintText content={formatDateTime(transfer.expiresAt, i18n.language)}>
      <time dateTime={iso}>{formatRelative(transfer.expiresAt, i18n.language)}</time>
    </HintText>
  );
}

export default function TransfersPage() {
  const { t, i18n } = useTranslation();
  const { params, update, page } = useUrlState();
  const { status, mode, source, q } = readListParams(params);
  const [search, setSearch] = useUrlSearch(q, update);

  const query = { page, pageSize: PAGE_SIZE_DEFAULT, status, mode, source, q: q || undefined };
  const list = useQuery({
    queryKey: queryKeys.transfers.list(query),
    queryFn: () => listTransfers(query),
    placeholderData: keepPreviousData,
  });

  const changingPage = useLastPageFallback(list, page, update);
  const filtered = Boolean(status || mode || source || q);
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;
  const untitled = t('transfers.list.untitled');
  const locale = i18n.language;
  const phone = usePhoneShell();

  const newButton = (
    <Button asChild>
      <Link to="/">
        <Plus aria-hidden="true" />
        {t('transfers.list.new')}
      </Link>
    </Button>
  );

  return (
    <>
      <PageHeader
        title={t('transfers.title')}
        description={t('transfers.list.description')}
        actions={newButton}
        phoneActions={null}
        hideDescriptionOnPhone
      />

      <ListFilters
        label={t('transfers.list.filters')}
        className="sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_12rem_12rem_12rem]"
        search={{
          id: 'transfers-search',
          label: t('transfers.list.search'),
          placeholder: t('transfers.list.searchPlaceholder'),
          value: search,
          onChange: setSearch,
          className: 'sm:col-span-2 lg:col-span-1',
        }}
        onClear={() => update({ status: undefined, mode: undefined, source: undefined })}
        filters={[
          {
            id: 'transfers-status',
            label: t('transfers.list.status'),
            value: status ?? '',
            onChange: (value) => update({ status: value }),
            options: [
              { value: '', label: t('transfers.list.allStatuses') },
              ...STATUS_FILTERS.map((value) => ({ value, label: t(`common.status.${value}`) })),
            ],
          },
          {
            id: 'transfers-mode',
            label: t('transfers.list.mode'),
            value: mode ?? '',
            onChange: (value) => update({ mode: value }),
            options: [
              { value: '', label: t('transfers.list.allModes') },
              { value: 'link', label: t('transfers.mode.link') },
              { value: 'email', label: t('transfers.mode.email') },
            ],
          },
          {
            id: 'transfers-source',
            label: t('transfers.list.origin'),
            value: source ?? '',
            onChange: (value) => update({ source: value }),
            options: [
              { value: '', label: t('transfers.list.allOrigins') },
              { value: 'sent', label: t('transfers.origin.sent') },
              { value: 'received', label: t('transfers.origin.received') },
            ],
          },
        ]}
      />

      {list.isPending || changingPage ? (
        <LoadingState variant="skeleton" lines={5} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState
          title={filtered ? t('transfers.list.noResults') : t('transfers.list.emptyTitle')}
          description={
            filtered ? t('transfers.list.noResultsHint') : t('transfers.list.emptyDescription')
          }
          action={
            filtered ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSearch('');
                  update({ q: undefined, status: undefined, mode: undefined, source: undefined });
                }}
              >
                {t('transfers.list.clearFilters')}
              </Button>
            ) : (
              newButton
            )
          }
        />
      ) : (
        <div className={cn(list.isPlaceholderData && 'opacity-60')} aria-busy={list.isFetching}>
          <p className="text-muted-foreground mb-2 text-sm max-md:mt-3 max-md:mb-0" role="status">
            {t('common.pagination.total', { count: list.data.total })}
          </p>

          {phone ? (
            <ul>
              {list.data.items.map((transfer) => (
                <TransferRow key={transfer.id} transfer={transfer} fallbackTitle={untitled} />
              ))}
            </ul>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('transfers.list.columns.transfer')}</TableHead>
                  <TableHead>{t('transfers.list.columns.status')}</TableHead>
                  <TableHead>{t('transfers.list.columns.mode')}</TableHead>
                  <TableHead className="text-right">{t('transfers.list.columns.size')}</TableHead>
                  <TableHead className="text-right">{t('transfers.list.columns.files')}</TableHead>
                  <TableHead className="text-right">
                    {t('transfers.list.columns.downloads')}
                  </TableHead>
                  <TableHead>{t('transfers.list.columns.created')}</TableHead>
                  <TableHead>{t('transfers.list.columns.expires')}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t('transfers.list.columns.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data.items.map((transfer) => (
                  <TableRow key={transfer.id}>
                    <TableCell className="max-w-64 whitespace-normal">
                      <Link
                        to={`/transfers/${transfer.id}`}
                        className="font-medium break-words underline-offset-4 hover:underline"
                      >
                        {transferTitle(transfer, untitled)}
                      </Link>
                      <ReceivedFrom
                        transfer={transfer}
                        className="text-muted-foreground mt-1 flex items-center gap-1 text-xs"
                      />
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={transfer.status} />
                    </TableCell>
                    <TableCell>
                      <ModeLabel
                        mode={transfer.mode}
                        link={transfer.status === 'active' ? transfer.shareUrl : null}
                        title={transferTitle(transfer, untitled)}
                      />
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      {formatBytes(transfer.totalBytes, locale)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      {transfer.fileCount}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      {downloadsText(transfer)}
                    </TableCell>
                    <TableCell>{formatDateTime(transfer.createdAt, locale)}</TableCell>
                    <TableCell>
                      <Expires transfer={transfer} />
                    </TableCell>
                    <TableCell>
                      <TransferActionsMenu transfer={transfer} fallbackTitle={untitled} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}

          {pages > 1 ? (
            <Pager
              className="mt-6"
              page={page}
              pageSize={list.data.pageSize}
              total={list.data.total}
              showTotal={false}
              onPageChange={(next) => update({ page: String(next) })}
            />
          ) : null}
        </div>
      )}
    </>
  );
}
