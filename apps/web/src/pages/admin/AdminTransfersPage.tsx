import { TRANSFER_MODES, TRANSFER_SOURCES, TRANSFER_STATUSES } from '@easysend/shared';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { loadFailed, queryKeys } from '@/app/query';
import { ListFilters } from '@/components/common/ListFilters';
import { TransferRow } from '../transfers/TransferRow';
import { TransferTable } from '../transfers/TransferTable';
import { Pager } from '@/components/common/Pager';
import { PageHeader } from '@/components/common/PageHeader';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { Button } from '@/components/ui/button';
import { listUsers } from '@/lib/api/admin';
import { adminListTransfers } from '@/lib/api/transfers';
import { useRowLists } from '@/hooks/use-mobile';
import { readSearch, useLastPageFallback, useUrlSearch, useUrlState } from '@/hooks/use-url-state';

const PAGE_SIZE = 20;

export default function AdminTransfersPage() {
  const { t } = useTranslation();
  const { params, update, page } = useUrlState();
  const rows = useRowLists();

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
      ) : loadFailed(transfers) ? (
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
                {t('common.filters.clear')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-4" aria-busy={transfers.isFetching}>
          {rows ? (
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
            <TransferTable
              label={t('admin.transfersTitle')}
              transfers={transfers.data.items}
              fallbackTitle={t('admin.transfers.untitled')}
              showOwner
            />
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
