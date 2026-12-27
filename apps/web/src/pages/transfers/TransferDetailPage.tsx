import type { TransferDetail } from '@easysend/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Mail, Pencil, Trash2, Upload } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useParams } from 'react-router';
import { useSession } from '@/app/providers/SessionProvider';
import { queryKeys } from '@/app/query';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { CopyButton } from '@/components/common/CopyButton';
import { LinkPanel } from '@/components/common/LinkPanel';
import { HintText } from '@/components/common/HintTooltip';
import { PageHeader } from '@/components/common/PageHeader';
import { RowActionsMenu, restoreRowFocus } from '@/components/common/RowActionsMenu';
import { EmptyState, ErrorState, LoadingState } from '@/components/common/States';
import { StatusBadge } from '@/components/common/StatusBadge';
import { StatusText } from '@/components/common/StatusText';
import { usePhoneShell } from '@/components/layout/shell-context';
import { Button } from '@/components/ui/button';
import { isApiError } from '@/lib/api/client';
import { displayPath } from '@/features/upload/folders';
import { FileTree } from '@/components/files/FileTree';
import { deleteTransferFile, getTransfer } from '@/lib/api/transfers';
import { errorMessage } from '@/lib/errors';
import { formatBytes, formatDateTime, formatRelative } from '@/lib/format';
import { notifyError, notifySuccess } from '@/lib/toast';
import { useTransferActions } from './actions/useTransferActions';
import { DownloadLog } from './detail/DownloadLog';
import { EditTransferDialog } from './detail/EditTransferDialog';
import { downloadsText, transferTitle } from './list-utils';
import { ExpiryText } from './ExpiryText';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 max-md:border-b max-md:py-3">
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd className="text-sm break-words max-md:text-base">{children}</dd>
    </div>
  );
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function TransferDetailPage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const { user, isAdmin } = useSession();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [confirm, setConfirm] = useState<'revoke' | 'delete' | null>(null);
  const [fileToDelete, setFileToDelete] = useState<TransferDetail['files'][number] | null>(null);
  const locale = i18n.language;
  const phone = usePhoneShell();

  const query = useQuery({
    queryKey: queryKeys.transfers.detail(id),
    queryFn: () => getTransfer(id),
    // A draft keeps changing while its files are being encrypted.
    refetchInterval: (q) => (q.state.data?.status === 'uploading' ? 5000 : false),
  });

  const {
    revoke,
    remove: removeTransfer,
    resend,
    resending,
    refreshLists,
  } = useTransferActions(id, { isDraft: query.data?.status === 'uploading' });

  if (query.isPending) {
    return (
      <>
        <PageHeader title={t('transfers.detailTitle')} />
        <LoadingState variant="skeleton" lines={6} />
      </>
    );
  }
  if (query.isError) {
    const notFound = isApiError(query.error) && query.error.code === 'TRANSFER_NOT_FOUND';
    return (
      <>
        <PageHeader
          title={notFound ? t('transfers.detail.notFoundTitle') : t('transfers.detailTitle')}
        />
        {notFound ? (
          <EmptyState
            title={t('transfers.detail.notFoundTitle')}
            description={t('errors.TRANSFER_NOT_FOUND')}
            action={
              <Button asChild variant="outline">
                <Link to="/transfers">{t('transfers.detail.backToList')}</Link>
              </Button>
            }
          />
        ) : (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        )}
      </>
    );
  }

  const transfer = query.data;
  const isDraft = transfer.status === 'uploading';
  const isActive = transfer.status === 'active';
  const isReceived = transfer.source === 'received';
  const showOwner = isAdmin && user !== null && transfer.ownerId !== user.id;

  const remove = async () => {
    await removeTransfer();
    void navigate('/transfers');
  };

  const removeFile = async () => {
    if (!fileToDelete) return;
    try {
      await deleteTransferFile(id, fileToDelete.id);
    } catch (error) {
      notifyError(errorMessage(t, error));
      throw error;
    }
    notifySuccess(t('transfers.detail.fileDeleted'));
    await queryClient.invalidateQueries({ queryKey: queryKeys.transfers.detail(id) });
    refreshLists();
  };

  const title = transferTitle(transfer, t('transfers.list.untitled'));

  const actions = (
    <>
      {isDraft ? (
        <Button asChild>
          <Link to="/">
            <Upload aria-hidden="true" />
            {t('transfers.detail.resumeUpload')}
          </Link>
        </Button>
      ) : null}
      {isActive ? (
        <Button type="button" variant="outline" onClick={() => setEditing(true)}>
          <Pencil aria-hidden="true" />
          {t('common.actions.edit')}
        </Button>
      ) : null}
      {isActive && transfer.mode === 'email' && !isReceived ? (
        <Button type="button" variant="outline" disabled={resending} onClick={() => void resend()}>
          <Mail aria-hidden="true" />
          {resending ? t('common.actions.working') : t('transfers.detail.resend')}
        </Button>
      ) : null}
      {isActive ? (
        <Button type="button" variant="outline" onClick={() => setConfirm('revoke')}>
          <Ban aria-hidden="true" />
          {t('common.actions.revoke')}
        </Button>
      ) : null}
      <Button type="button" variant="destructive" onClick={() => setConfirm('delete')}>
        <Trash2 aria-hidden="true" />
        {t('common.actions.delete')}
      </Button>
    </>
  );

  const phoneMenu = (
    <RowActionsMenu
      variant="ghost"
      label={t('transfers.actions.menu', { title })}
      actions={[
        {
          key: 'edit',
          label: t('common.actions.edit'),
          icon: Pencil,
          hidden: !isActive,
          onSelect: () => setEditing(true),
        },
        {
          key: 'resend',
          label: t('transfers.detail.resend'),
          icon: Mail,
          hidden: !isActive || transfer.mode !== 'email' || isReceived,
          disabled: resending,
          onSelect: () => void resend(),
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
  const restoreFocus = phone ? { onCloseAutoFocus: restoreRowFocus } : {};

  return (
    <>
      <PageHeader title={title} actions={actions} phoneActions={phoneMenu} />
      <div className="max-w-4xl space-y-8">
        {phone ? (
          <p className="text-base">
            <StatusText status={transfer.status}>
              <span className="text-muted-foreground">
                <ExpiryText status={transfer.status} expiresAt={transfer.expiresAt} />
              </span>
            </StatusText>
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge status={transfer.status} />
            <Button asChild variant="link" className="px-0 underline underline-offset-4">
              <Link to="/transfers">{t('transfers.detail.backToList')}</Link>
            </Button>
          </div>
        )}

        {isDraft ? (
          <p className="border-border border p-4 text-sm">{t('transfers.detail.draftNotice')}</p>
        ) : null}
        {isDraft && phone ? (
          <Button asChild className="h-12 w-full">
            <Link to="/">
              <Upload aria-hidden="true" />
              {t('transfers.detail.resumeUpload')}
            </Link>
          </Button>
        ) : null}

        {isReceived ? (
          <Section id="sender-heading" title={t('transfers.detail.sender')}>
            <dl className="border-border grid gap-x-6 max-md:grid-cols-2 max-md:gap-x-5 md:grid-cols-2 md:gap-y-4 md:border md:p-4">
              <Fact label={t('transfers.detail.senderName')}>
                {transfer.senderName ?? t('transfers.detail.anonymousSender')}
              </Fact>
              <Fact label={t('transfers.detail.senderEmail')}>
                {transfer.senderEmail ?? t('transfers.detail.anonymousSender')}
              </Fact>
            </dl>
            {transfer.uploadRequestId ? (
              <p className="text-sm">
                {t('transfers.detail.receivedVia')}:{' '}
                <Link
                  to={`/requests/${transfer.uploadRequestId}`}
                  className="underline underline-offset-4"
                >
                  {t('transfers.detail.openRequest')}
                </Link>
              </p>
            ) : null}
          </Section>
        ) : null}

        {isActive && transfer.shareUrl ? (
          <Section id="share-heading" title={t('transfers.detail.shareLink')}>
            <LinkPanel
              id="share-url"
              url={transfer.shareUrl}
              copyLabel={t('transfers.success.copyLink')}
              title={title}
              aria-labelledby="share-heading"
            />
          </Section>
        ) : null}

        <Section id="facts-heading" title={t('transfers.detail.details')}>
          <dl className="border-border grid gap-x-6 max-md:grid-cols-2 max-md:gap-x-5 md:grid-cols-2 md:gap-y-4 md:border md:p-4 lg:grid-cols-3">
            <Fact label={t('transfers.detail.mode')}>{t(`transfers.mode.${transfer.mode}`)}</Fact>
            <Fact label={t('transfers.detail.created')}>
              {formatDateTime(transfer.createdAt, locale)}
            </Fact>
            {!isDraft ? (
              <Fact label={t('transfers.detail.expires')}>
                {transfer.expiresAt === null ? (
                  t('common.neverExpires')
                ) : (
                  <>
                    <time dateTime={new Date(transfer.expiresAt * 1000).toISOString()}>
                      {formatDateTime(transfer.expiresAt, locale)}
                    </time>{' '}
                    <span className="text-muted-foreground">
                      ({formatRelative(transfer.expiresAt, locale)})
                    </span>
                  </>
                )}
              </Fact>
            ) : null}
            <Fact label={t('transfers.detail.size')}>
              <span className="md:font-mono">{formatBytes(transfer.totalBytes, locale)}</span> ·{' '}
              {t('common.units.files', { count: transfer.fileCount })}
            </Fact>
            <Fact label={t('transfers.detail.downloads')}>
              <span className="md:font-mono">{downloadsText(transfer)}</span>
              {transfer.maxDownloads === null ? (
                <span className="text-muted-foreground"> ({t('transfers.detail.unlimited')})</span>
              ) : null}
            </Fact>
            <Fact label={t('transfers.detail.password')}>
              {transfer.hasPassword
                ? t('transfers.detail.passwordSet')
                : t('transfers.detail.passwordNone')}
            </Fact>
            <Fact label={t('transfers.detail.firstDownload')}>
              {transfer.firstDownloadedAt
                ? formatDateTime(transfer.firstDownloadedAt, locale)
                : t('transfers.detail.never')}
            </Fact>
            {showOwner ? (
              <Fact label={t('transfers.detail.owner')}>{transfer.ownerEmail}</Fact>
            ) : null}
          </dl>
        </Section>

        {transfer.message ? (
          <Section id="message-heading" title={t('transfers.detail.message')}>
            <p className="border-border text-sm break-words whitespace-pre-wrap max-md:text-base md:border md:p-4">
              {transfer.message}
            </p>
          </Section>
        ) : null}

        <Section id="files-heading" title={t('transfers.detail.files')}>
          {transfer.files.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t('transfers.detail.noFiles')}</p>
          ) : (
            <FileTree
              files={transfer.files}
              defaultOpen={phone ? false : undefined}
              fileRowClassName="flex items-center gap-x-4 gap-y-1 py-2 max-md:min-h-13 md:flex-wrap md:pl-3"
              renderFile={(file, folder) => (
                <>
                  <span className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere] max-md:text-base md:basis-48">
                    {file.name}
                    {folder ? (
                      <span className="text-muted-foreground block text-sm">{folder}</span>
                    ) : null}
                  </span>
                  <span className="text-muted-foreground font-mono text-xs">
                    {formatBytes(file.sizeBytes, locale)}
                  </span>
                  {/* The checksum is for a computer: a phone has no way to verify it. */}
                  <span className="hidden items-center md:flex">
                    <HintText content={file.sha256}>
                      <code className="text-muted-foreground font-mono text-xs">
                        SHA-256 {file.sha256.slice(0, 12)}…
                      </code>
                    </HintText>
                    <CopyButton
                      value={file.sha256}
                      variant="ghost"
                      size="icon"
                      aria-label={t('transfers.detail.copyHash', { name: file.name })}
                    >
                      <span className="sr-only">{t('common.actions.copy')}</span>
                    </CopyButton>
                  </span>
                  {isDraft ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t('transfers.detail.deleteFile', { name: file.name })}
                      onClick={() => setFileToDelete(file)}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  ) : (
                    <span className="w-2 max-md:hidden" />
                  )}
                </>
              )}
            />
          )}
          {isDraft && transfer.uploads.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-sm font-medium">{t('transfers.detail.uploads')}</h3>
              <ul className="divide-border border-border divide-y max-md:border-y md:border">
                {transfer.uploads.map((upload) => (
                  <li
                    key={upload.id}
                    className="flex flex-wrap justify-between gap-2 py-2.5 md:px-3 md:py-2 text-sm"
                  >
                    <span className="min-w-0 break-all">
                      {displayPath(upload.path, upload.fileName)}
                    </span>
                    <span className="text-muted-foreground">
                      <span className="font-mono text-xs">
                        {formatBytes(upload.totalSize, locale)}
                      </span>{' '}
                      · {t(`transfers.detail.uploadStatus.${upload.status}`)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </Section>

        {transfer.mode === 'email' && !isReceived ? (
          <Section id="recipients-heading" title={t('transfers.detail.recipients')}>
            {transfer.recipients.length === 0 ? (
              <p className="text-muted-foreground text-sm">{t('transfers.detail.noRecipients')}</p>
            ) : (
              <ul className="divide-border border-border divide-y max-md:border-y md:border">
                {transfer.recipients.map((recipient) => (
                  <li
                    key={recipient.email}
                    className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2.5 md:px-3 md:py-2 text-sm"
                  >
                    <span className="min-w-0 break-all">{recipient.email}</span>
                    <span className="text-muted-foreground">
                      {recipient.notifiedAt
                        ? t('transfers.detail.notified', {
                            date: formatDateTime(recipient.notifiedAt, locale),
                          })
                        : t('transfers.detail.notNotified')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        ) : null}

        {!isDraft ? (
          <Section id="log-heading" title={t('transfers.detail.downloadLog')}>
            <DownloadLog transferId={transfer.id} />
          </Section>
        ) : null}
      </div>

      {isActive ? (
        <EditTransferDialog
          transfer={transfer}
          open={editing}
          onOpenChange={setEditing}
          {...restoreFocus}
        />
      ) : null}

      <ConfirmDialog
        open={confirm === 'revoke'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t('transfers.detail.revokeTitle')}
        description={t('transfers.detail.revokeDescription')}
        confirmLabel={t('common.actions.revoke')}
        destructive
        {...restoreFocus}
        onConfirm={revoke}
      />
      <ConfirmDialog
        open={confirm === 'delete'}
        onOpenChange={(open) => !open && setConfirm(null)}
        title={t(isDraft ? 'transfers.detail.deleteDraftTitle' : 'transfers.detail.deleteTitle')}
        description={t(
          isDraft
            ? 'transfers.detail.deleteDraftDescription'
            : 'transfers.detail.deleteDescription',
        )}
        confirmLabel={t('common.actions.delete')}
        destructive
        {...restoreFocus}
        onConfirm={remove}
      />
      <ConfirmDialog
        open={fileToDelete !== null}
        onOpenChange={(open) => !open && setFileToDelete(null)}
        title={t('transfers.detail.deleteFileTitle')}
        description={t('transfers.detail.deleteFileDescription', {
          name: fileToDelete?.name ?? '',
        })}
        confirmLabel={t('common.actions.delete')}
        destructive
        onConfirm={removeFile}
      />
    </>
  );
}
