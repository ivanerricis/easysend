import { TRANSFER_MODES, TRANSFER_SOURCES, TRANSFER_STATUSES } from '@easysend/shared';
import { useQuery } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { queryKeys } from '@/app/query';
import { ShareLinkButton } from '../transfers/actions/ShareLinkButton';
import { TransferActionsMenu } from '../transfers/actions/TransferActionsMenu';
import { ReceivedFrom } from '../transfers/ReceivedFrom';
import { ListFilters } from '@/components/common/ListFilters';
import { TransferRow } from '../transfers/TransferRow';
import { Pager } from '@/components/common/Pager';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { StatusBadge } from '@/components/common/StatusBadge';
import { usePhoneShell } from '@/components/layout/shell-context';
import { Button } from '@/components/ui/button';
import { listUsers } from '@/lib/api/admin';
import { adminListTransfers } from '@/lib/api/transfers';
import { formatBytes, formatDateTime } from '@/lib/format';
import {
  DataBody,
  DataCell,
  DataHead,
  DataHeadCell,
  DataRow,
  DataTable,
} from './components/DataTable';
import { readSearch, useLastPageFallback, useUrlSearch, useUrlState } from '@/hooks/use-url-state';

const PAGE_SIZE = 20;

export default function AdminTransfersPage() {
  const { t, i18n } = useTranslation();
  const { params, update, page } = useUrlState();
  const phone = usePhoneShell();

  const q = readSearch(params);
  const status = TRANSFER_STATUSES.find((value) => value === params.get('status'));
  const mode = TRANSFER_MODES.find((value) => value === params.get('mode'));
  const source = TRANSFER_SOURCES.find((value) => value === params.get('source'));
  const ownerId = params.get('owner') ?? '';

  const [search, setSearch] = useUrlSearch(q, update);

  const owners = useQuery({
    queryKey: queryKeys.admin.users({ pageSize: 100, purpose: 'owners' }),
    queryFn: () => listUsers({ pageSize: 100 }),
  });

  const query = {
    page,
    pageSize: PAGE_SIZE,
    ...(q ? { q } : {}),
    ...(status ? { status } : {}),
    ...(mode ? { mode } : {}),
    ...(source ? { source } : {}),
    ...(ownerId ? { ownerId } : {}),
  };
  const transfers = useQuery({
    queryKey: queryKeys.admin.transfers(query),
    queryFn: () => adminListTransfers(query),
    placeholderData: (previous) => previous,
  });

  const changingPage = useLastPageFallback(transfers, page, update);
  const filtered =
    q !== '' ||
    status !== undefined ||
    mode !== undefined ||
    source !== undefined ||
    ownerId !== '';

  return (
    <>
      <PageHeader
        title={t('admin.transfersTitle')}
        description={t('admin.transfers.description')}
        hideDescriptionOnPhone
      />

      <ListFilters
        label={t('admin.transfers.filters.region')}
        showLabels
        className="mb-4 sm:grid-cols-2 lg:grid-cols-4"
        search={{
          id: 'transfers-search',
          label: t('admin.transfers.filters.search'),
          placeholder: t('admin.transfers.filters.searchPlaceholder'),
          value: search,
          onChange: setSearch,
          className: 'sm:col-span-2 lg:col-span-4',
        }}
        onClear={() =>
          update({ status: undefined, mode: undefined, source: undefined, owner: undefined })
        }
        filters={[
          {
            id: 'transfers-status',
            label: t('admin.transfers.filters.status'),
            value: status ?? '',
            onChange: (value) => update({ status: value }),
            options: [
              { value: '', label: t('admin.transfers.filters.allStatuses') },
              ...TRANSFER_STATUSES.map((value) => ({ value, label: t(`common.status.${value}`) })),
            ],
          },
          {
            id: 'transfers-mode',
            label: t('admin.transfers.filters.mode'),
            value: mode ?? '',
            onChange: (value) => update({ mode: value }),
            options: [
              { value: '', label: t('admin.transfers.filters.allModes') },
              ...TRANSFER_MODES.map((value) => ({
                value,
                label: t(`admin.transfers.modes.${value}`),
              })),
            ],
          },
          {
            id: 'transfers-source',
            label: t('admin.transfers.filters.origin'),
            value: source ?? '',
            onChange: (value) => update({ source: value }),
            options: [
              { value: '', label: t('admin.transfers.filters.allOrigins') },
              ...TRANSFER_SOURCES.map((value) => ({
                value,
                label: t(`transfers.origin.${value}`),
              })),
            ],
          },
          {
            id: 'transfers-owner',
            label: t('admin.transfers.filters.owner'),
            value: ownerId,
            onChange: (value) => update({ owner: value }),
            className: 'sm:col-span-2 lg:col-span-1',
            options: [
              { value: '', label: t('admin.transfers.filters.allOwners') },
              ...(ownerId && !owners.data?.items.some((owner) => owner.id === ownerId)
                ? [{ value: ownerId, label: ownerId }]
                : []),
              ...(owners.data?.items ?? []).map((owner) => ({
                value: owner.id,
                label: owner.email,
              })),
            ],
          },
        ]}
      />

      {transfers.isPending || changingPage ? (
        <LoadingState variant="skeleton" lines={5} />
      ) : transfers.isError ? (
        <ErrorState error={transfers.error} onRetry={() => void transfers.refetch()} />
      ) : transfers.data.items.length === 0 ? (
        <EmptyState
          title={filtered ? t('admin.transfers.emptyFiltered') : t('admin.transfers.empty')}
          action={
            filtered ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSearch('');
                  update({
                    q: undefined,
                    status: undefined,
                    mode: undefined,
                    source: undefined,
                    owner: undefined,
                  });
                }}
              >
                {t('admin.transfers.filters.clear')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4" aria-busy={transfers.isFetching}>
          {phone ? (
            <ul>
              {transfers.data.items.map((item) => (
                <TransferRow
                  key={item.id}
                  transfer={item}
                  fallbackTitle={t('admin.transfers.untitled')}
                  owner={item.ownerEmail}
                />
              ))}
            </ul>
          ) : (
            <DataTable aria-label={t('admin.transfersTitle')}>
              <DataHead>
                <DataRow>
                  <DataHeadCell>{t('admin.transfers.columns.transfer')}</DataHeadCell>
                  <DataHeadCell>{t('admin.transfers.columns.owner')}</DataHeadCell>
                  <DataHeadCell>{t('admin.transfers.columns.status')}</DataHeadCell>
                  <DataHeadCell>{t('admin.transfers.columns.content')}</DataHeadCell>
                  <DataHeadCell>{t('admin.transfers.columns.downloads')}</DataHeadCell>
                  <DataHeadCell>{t('admin.transfers.columns.expires')}</DataHeadCell>
                  <DataHeadCell>
                    <span className="sr-only">{t('admin.transfers.columns.actions')}</span>
                  </DataHeadCell>
                </DataRow>
              </DataHead>
              <DataBody>
                {transfers.data.items.map((item) => (
                  <DataRow key={item.id}>
                    <DataCell label={t('admin.transfers.columns.transfer')}>
                      <div className="min-w-0 text-right lg:text-left">
                        <Link
                          to={`/transfers/${item.id}`}
                          className="inline-block min-h-6 font-medium break-words underline underline-offset-4"
                        >
                          {item.title ?? t('admin.transfers.untitled')}
                        </Link>
                        <ReceivedFrom
                          transfer={item}
                          className="text-muted-foreground flex items-center justify-end gap-1 text-xs lg:justify-start"
                        />
                        <p className="text-muted-foreground flex items-center justify-end gap-1.5 text-xs lg:justify-start">
                          {item.status === 'active' && item.shareUrl ? (
                            <ShareLinkButton
                              url={item.shareUrl}
                              title={item.title ?? t('admin.transfers.untitled')}
                              label={t(`admin.transfers.modes.${item.mode}`)}
                            />
                          ) : (
                            t(`admin.transfers.modes.${item.mode}`)
                          )}
                          {item.mode === 'email'
                            ? ` · ${t('common.units.recipients', { count: item.recipientCount })}`
                            : ''}
                          {item.hasPassword ? (
                            <>
                              <Lock aria-hidden="true" className="size-3" />
                              <span>{t('admin.transfers.passwordProtected')}</span>
                            </>
                          ) : null}
                        </p>
                      </div>
                    </DataCell>
                    <DataCell label={t('admin.transfers.columns.owner')}>
                      <span className="break-all">{item.ownerEmail}</span>
                    </DataCell>
                    <DataCell label={t('admin.transfers.columns.status')}>
                      <StatusBadge status={item.status} />
                    </DataCell>
                    <DataCell label={t('admin.transfers.columns.content')}>
                      <span className="font-mono text-xs">
                        {t('common.units.files', { count: item.fileCount })} ·{' '}
                        {formatBytes(item.totalBytes, i18n.language)}
                      </span>
                    </DataCell>
                    <DataCell label={t('admin.transfers.columns.downloads')}>
                      <span className="font-mono">
                        {item.maxDownloads === null
                          ? item.downloadCount
                          : `${item.downloadCount} / ${item.maxDownloads}`}
                      </span>
                    </DataCell>
                    <DataCell label={t('admin.transfers.columns.expires')}>
                      {item.expiresAt === null
                        ? t('common.neverExpires')
                        : formatDateTime(item.expiresAt, i18n.language)}
                    </DataCell>
                    <DataCell>
                      <div className="max-lg:flex max-lg:w-full max-lg:justify-end">
                        <TransferActionsMenu
                          transfer={item}
                          fallbackTitle={t('admin.transfers.untitled')}
                        />
                      </div>
                    </DataCell>
                  </DataRow>
                ))}
              </DataBody>
            </DataTable>
          )}
          <Pager
            page={transfers.data.page}
            pageSize={transfers.data.pageSize}
            total={transfers.data.total}
            onPageChange={(next) => update({ page: String(next) })}
          />
        </div>
      )}
    </>
  );
}
