import { useQuery } from '@tanstack/react-query';
import { Ban, Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { loadFailed, queryKeys } from '@/app/query';
import { DetailColumns, DetailSection, Fact, Facts } from '@/components/common/Details';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { LinkPanel } from '@/components/common/LinkPanel';
import { PageHeader } from '@/components/common/PageHeader';
import { RowActionsMenu, restoreRowFocus } from '@/components/common/RowActionsMenu';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { StatusText } from '@/components/common/StatusText';
import { Button } from '@/components/ui/button';
import { isApiError } from '@/lib/api/client';
import { getUploadRequest } from '@/lib/api/requests';
import { formatDateTime, formatRelative } from '@/lib/format';
import { RequestFormDialog } from './RequestFormDialog';
import { useRequestActions } from './useRequestActions';
import { receivedText, submissionsText } from './utils';
import { TransferRow } from '@/pages/transfers/TransferRow';
import { ExpiryText } from '@/pages/transfers/ExpiryText';

export default function RequestDetailPage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<'revoke' | 'delete' | null>(null);
  const { revoke, remove: removeRequest } = useRequestActions(id);
  const locale = i18n.language;

  const query = useQuery({
    queryKey: queryKeys.requests.detail(id),
    queryFn: () => getUploadRequest(id),
  });

  if (query.isPending) {
    return (
      <>
        <PageHeader title={t('requests.detailTitle')} />
        <LoadingState variant="skeleton" lines={6} />
      </>
    );
  }
  if (loadFailed(query)) {
    const notFound = isApiError(query.error) && query.error.code === 'REQUEST_NOT_FOUND';
    return (
      <>
        <PageHeader
          title={notFound ? t('requests.detail.notFoundTitle') : t('requests.detailTitle')}
        />
        {notFound ? (
          <EmptyState
            title={t('requests.detail.notFoundTitle')}
            description={t('errors.REQUEST_NOT_FOUND')}
            action={
              <Button asChild variant="outline">
                <Link to="/requests">{t('requests.detail.backToList')}</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        )}
      </>
    );
  }

  const request = query.data;
  const isActive = request.status === 'active';
  const asked = [
    request.requireName ? t('requests.detail.askedName') : null,
    request.requireEmail ? t('requests.detail.askedEmail') : null,
  ].filter(Boolean);

  const remove = async () => {
    await removeRequest();
    void navigate('/requests');
  };

  const menu = (hideEdit: boolean) => (
    <RowActionsMenu
      variant={hideEdit ? 'outline' : 'ghost'}
      label={t('requests.actions.menu', { title: request.title })}
      actions={[
        {
          key: 'edit',
          label: t('common.actions.edit'),
          icon: Pencil,
          hidden: !isActive || hideEdit,
          onSelect: () => setEditing(true),
        },
        {
          key: 'revoke',
          label: t('common.actions.revoke'),
          icon: Ban,
          hidden: !isActive,
          destructive: true,
          onSelect: () => setConfirm('revoke'),
        },
        {
          key: 'delete',
          label: t('common.actions.delete'),
          icon: Trash2,
          destructive: true,
          onSelect: () => setConfirm('delete'),
        },
      ]}
    />
  );
  const status = (
    <StatusText status={request.status}>
      <span className="text-muted-foreground">
        <ExpiryText status={request.status} expiresAt={request.expiresAt} />
      </span>
    </StatusText>
  );

  return (
    <>
      <PageHeader
        title={request.title}
        back={{ to: '/requests', label: t('requests.detail.backToList') }}
        subtitle={status}
        phoneActions={menu(false)}
        actions={
          <>
            {isActive ? (
              <Button type="button" variant="outline" onClick={() => setEditing(true)}>
                <Pencil aria-hidden="true" />
                {t('common.actions.edit')}
              </Button>
            ) : null}
            {menu(true)}
          </>
        }
      />
      <DetailColumns
        panel={
          <>
            <DetailSection id="share-heading" title={t('requests.detail.shareLink')}>
              {isActive && request.shareUrl ? (
                <LinkPanel
                  id="share-url"
                  url={request.shareUrl}
                  copyLabel={t('requests.created.copy')}
                  title={request.title}
                  aria-labelledby="share-heading"
                />
              ) : (
                <p className="text-muted-foreground text-sm">{t('requests.detail.inactiveLink')}</p>
              )}
            </DetailSection>

            <DetailSection id="facts-heading" title={t('requests.detail.details')}>
              <Facts>
                <Fact label={t('requests.detail.created')}>
                  {formatDateTime(request.createdAt, locale)}
                </Fact>
                <Fact label={t('requests.detail.expires')}>
                  {request.expiresAt === null ? (
                    t('common.neverExpires')
                  ) : (
                    <>
                      <time dateTime={new Date(request.expiresAt * 1000).toISOString()}>
                        {formatDateTime(request.expiresAt, locale)}
                      </time>{' '}
                      <span className="text-muted-foreground">
                        ({formatRelative(request.expiresAt, locale)})
                      </span>
                    </>
                  )}
                </Fact>
                <Fact label={t('requests.detail.password')}>
                  {request.hasPassword
                    ? t('requests.detail.passwordSet')
                    : t('requests.detail.passwordNone')}
                </Fact>
                <Fact label={t('requests.detail.maxSubmissions')}>
                  <span className="tabular-nums">{submissionsText(request)}</span>
                  {request.maxSubmissions === null ? (
                    <span className="text-muted-foreground"> ({t('requests.unlimited')})</span>
                  ) : null}
                </Fact>
                <Fact label={t('requests.detail.maxSize')}>
                  <span className="tabular-nums">{receivedText(request, locale)}</span>
                  {request.maxTotalBytes === null ? (
                    <span className="text-muted-foreground"> ({t('requests.unlimited')})</span>
                  ) : null}
                </Fact>
                <Fact label={t('requests.detail.askedFields')}>
                  {asked.length > 0 ? asked.join(', ') : t('requests.detail.askedNone')}
                </Fact>
              </Facts>
            </DetailSection>
          </>
        }
      >
        {request.message ? (
          <DetailSection id="message-heading" title={t('requests.detail.message')}>
            <p className="text-base break-words whitespace-pre-wrap md:bg-muted md:rounded-lg md:p-4">
              {request.message}
            </p>
          </DetailSection>
        ) : null}

        <DetailSection id="transfers-heading" title={t('requests.detail.transfers')}>
          {request.transfers.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t('requests.detail.noTransfers')}</p>
          ) : (
            <ul className="border-t">
              {request.transfers.map((transfer) => (
                <TransferRow
                  key={transfer.id}
                  transfer={transfer}
                  fallbackTitle={t('transfers.list.untitled')}
                />
              ))}
            </ul>
          )}
        </DetailSection>
      </DetailColumns>

      {isActive ? (
        <RequestFormDialog
          request={request}
          open={editing}
          onOpenChange={setEditing}
          onCloseAutoFocus={restoreRowFocus}
        />
      ) : null}
      <ConfirmDialog
        open={confirm === 'revoke'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('requests.revokeTitle')}
        description={t('requests.revokeDescription')}
        confirmLabel={t('common.actions.revoke')}
        destructive
        onCloseAutoFocus={restoreRowFocus}
        onConfirm={revoke}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('requests.deleteTitle')}
        description={t('requests.deleteDescription')}
        confirmLabel={t('common.actions.delete')}
        destructive
        onCloseAutoFocus={restoreRowFocus}
        onConfirm={remove}
      />
    </>
  );
}
