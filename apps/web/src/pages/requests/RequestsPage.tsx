import { PAGE_SIZE_DEFAULT, type UploadRequestDetail } from '@easysend/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Lock, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { queryKeys } from '@/app/query';
import { HintText } from '@/components/common/HintTooltip';
import { ListFilters } from '@/components/common/ListFilters';
import { ListRow } from '@/components/common/ListRow';
import { PageHeader } from '@/components/common/PageHeader';
import { Pager } from '@/components/common/Pager';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { StatusBadge } from '@/components/common/StatusBadge';
import { StatusText } from '@/components/common/StatusText';
import { usePhoneShell } from '@/components/layout/shell-context';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useLastPageFallback, useUrlSearch, useUrlState } from '@/hooks/use-url-state';
import { listUploadRequests } from '@/lib/api/requests';
import { formatDateTime, formatRelative } from '@/lib/format';
import { cn } from '@/lib/utils';
import { CopyLinkIcon } from '@/pages/transfers/actions/CopyLinkIcon';
import { ExpiryText } from '@/pages/transfers/ExpiryText';
import { CreatedLinkCard } from './CreatedLinkCard';
import { RequestActionsMenu } from './RequestActionsMenu';
import { RequestFormDialog } from './RequestFormDialog';
import { readRequestParams, receivedText, submissionsText } from './utils';

const STATUS_FILTERS = ['active', 'revoked', 'expired'] as const;

function Expires({ expiresAt }: { expiresAt: number | null }) {
  const { t, i18n } = useTranslation();
  if (expiresAt === null) return <span>{t('common.neverExpires')}</span>;
  return (
    <HintText content={formatDateTime(expiresAt, i18n.language)}>
      <time dateTime={new Date(expiresAt * 1000).toISOString()}>
        {formatRelative(expiresAt, i18n.language)}
      </time>
    </HintText>
  );
}

function Title({ title, hasPassword }: { title: string; hasPassword: boolean }) {
  const { t } = useTranslation();
  return (
    <>
      {title}
      {hasPassword ? (
        <Lock
          aria-label={t('requests.detail.passwordSet')}
          role="img"
          className="text-muted-foreground ml-1.5 inline size-3.5 align-text-bottom"
        />
      ) : null}
    </>
  );
}

export default function RequestsPage() {
  const { t, i18n } = useTranslation();
  const { params, update, page } = useUrlState();
  const { status, q } = readRequestParams(params);
  const [search, setSearch] = useUrlSearch(q, update);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<UploadRequestDetail | null>(null);
  const locale = i18n.language;
  const phone = usePhoneShell();

  const query = { page, pageSize: PAGE_SIZE_DEFAULT, status, q: q || undefined };
  const list = useQuery({
    queryKey: queryKeys.requests.list(query),
    queryFn: () => listUploadRequests(query),
    placeholderData: keepPreviousData,
  });

  const changingPage = useLastPageFallback(list, page, update);
  const filtered = Boolean(status || q);
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / list.data.pageSize)) : 1;

  const newButton = (
    <Button type="button" onClick={() => setCreating(true)}>
      <Plus aria-hidden="true" />
      {t('requests.list.new')}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={t('requests.title')}
        description={t('requests.list.description')}
        actions={newButton}
        hideDescriptionOnPhone={list.data?.total !== 0}
      />

      {created ? <CreatedLinkCard request={created} onDismiss={() => setCreated(null)} /> : null}

      <ListFilters
        label={t('requests.list.filters')}
        className="sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_12rem]"
        search={{
          id: 'requests-search',
          label: t('requests.list.search'),
          placeholder: t('requests.list.searchPlaceholder'),
          value: search,
          onChange: setSearch,
          className: 'sm:col-span-2 lg:col-span-1',
        }}
        onClear={() => update({ status: undefined })}
        filters={[
          {
            id: 'requests-status',
            label: t('requests.list.status'),
            value: status ?? '',
            onChange: (value) => update({ status: value }),
            className: 'sm:col-span-2 lg:col-span-1',
            options: [
              { value: '', label: t('requests.list.allStatuses') },
              ...STATUS_FILTERS.map((value) => ({ value, label: t(`common.status.${value}`) })),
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
          title={filtered ? t('requests.list.noResults') : t('requests.list.emptyTitle')}
          description={
            filtered ? t('requests.list.noResultsHint') : t('requests.list.emptyDescription')
          }
          action={
            filtered ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSearch('');
                  update({ q: undefined, status: undefined });
                }}
              >
                {t('requests.list.clearFilters')}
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
              {list.data.items.map((request) => (
                <ListRow
                  key={request.id}
                  to={`/requests/${request.id}`}
                  title={<Title title={request.title} hasPassword={request.hasPassword} />}
                  muted={request.status !== 'active'}
                  detail={
                    <>
                      {t('requests.list.received', {
                        count: request.submissionCount,
                        value: submissionsText(request),
                      })}{' '}
                      · {receivedText(request, locale)}
                    </>
                  }
                  status={
                    <StatusText status={request.status}>
                      <ExpiryText status={request.status} expiresAt={request.expiresAt} />
                    </StatusText>
                  }
                  actions={
                    <>
                      {request.status === 'active' && request.shareUrl ? (
                        <CopyLinkIcon url={request.shareUrl} title={request.title} />
                      ) : null}
                      <RequestActionsMenu request={request} variant="ghost" />
                    </>
                  }
                />
              ))}
            </ul>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('requests.list.columns.request')}</TableHead>
                  <TableHead>{t('requests.list.columns.status')}</TableHead>
                  <TableHead className="text-right">
                    {t('requests.list.columns.submissions')}
                  </TableHead>
                  <TableHead className="text-right">{t('requests.list.columns.size')}</TableHead>
                  <TableHead>{t('requests.list.columns.expires')}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t('requests.list.columns.actions')}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data.items.map((request) => (
                  <TableRow key={request.id}>
                    <TableCell className="max-w-64 whitespace-normal">
                      <Link
                        to={`/requests/${request.id}`}
                        className="font-medium break-words underline-offset-4 hover:underline"
                      >
                        <Title title={request.title} hasPassword={request.hasPassword} />
                      </Link>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={request.status} />
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      {submissionsText(request)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs">
                      {receivedText(request, locale)}
                    </TableCell>
                    <TableCell>
                      <Expires expiresAt={request.expiresAt} />
                    </TableCell>
                    <TableCell>
                      <RequestActionsMenu request={request} />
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

      <RequestFormDialog open={creating} onOpenChange={setCreating} onCreated={setCreated} />
    </>
  );
}
