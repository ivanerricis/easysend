import type { DownloadFile } from '@easysend/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Download } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { useAppearance } from '@/app/providers/AppearanceProvider';
import { queryKeys } from '@/app/query';
import { Fact, Facts } from '@/components/common/Details';
import { RequestId } from '@/components/common/RequestId';
import { PageHeader } from '@/components/common/PageHeader';
import { LoadingState } from '@/components/common/States';
import { UnlockCard } from '@/components/common/UnlockCard';
import { PublicCard } from '@/components/layout/PublicLayout';
import { FileTree } from '@/components/files/FileTree';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { useIsMobile } from '@/hooks/use-mobile';
import { displayPath } from '@/features/upload/folders';
import { isApiError } from '@/lib/api/client';
import {
  downloadFileUrl,
  downloadZipUrl,
  getDownloadInfo,
  unlockDownload,
} from '@/lib/api/downloads';
import { formatBytes, formatDateTime, formatRelative } from '@/lib/format';
import { PhoneTransferView } from './PhoneTransferView';

/** Delay before the counter is refetched after a download link was clicked. */
export const REFETCH_DELAY_MS = 2000;
/** Warn the recipient when this many downloads (or fewer) are left. */
const LOW_DOWNLOADS_THRESHOLD = 3;

function errorStateKey(error: unknown): string {
  if (!isApiError(error)) return 'generic';
  switch (error.code) {
    case 'TRANSFER_NOT_FOUND':
      return 'notFound';
    case 'TRANSFER_EXPIRED':
      return 'expired';
    case 'TRANSFER_REVOKED':
      return 'revoked';
    case 'DOWNLOAD_LIMIT_REACHED':
      return 'limit';
    case 'RATE_LIMITED':
      return 'rateLimited';
    default:
      return 'generic';
  }
}

/** Full-page state with its own h1 (not found, expired, revoked, limit, rate limit, generic). */
function ErrorView({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  const key = errorStateKey(error);
  const retryable = key === 'rateLimited' || key === 'generic';
  const requestId = isApiError(error) ? error.requestId : undefined;
  return (
    <PublicCard width="default">
      <PageHeader title={t(`download.states.${key}.title`)} />
      <p className="text-muted-foreground text-sm">{t(`download.states.${key}.description`)}</p>
      {key === 'generic' ? <RequestId requestId={requestId} className="mt-3" /> : null}
      {retryable ? (
        <Button type="button" variant="outline" className="mt-6" onClick={onRetry}>
          {t('common.actions.retry')}
        </Button>
      ) : null}
    </PublicCard>
  );
}

function UnlockView({
  token,
  expiresAt,
  onUnlocked,
}: {
  token: string;
  expiresAt: number | null;
  onUnlocked: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  return (
    <UnlockCard
      title={t('download.locked.title')}
      description={t('download.locked.description')}
      expiresLabel={
        expiresAt === null
          ? t('download.expiresNever')
          : t('download.expires', {
              date: formatDateTime(expiresAt, i18n.language),
              relative: formatRelative(expiresAt, i18n.language),
            })
      }
      unlock={(password) => unlockDownload(token, { password })}
      onUnlocked={onUnlocked}
    />
  );
}

interface TransferViewProps {
  token: string;
  info: Extract<Awaited<ReturnType<typeof getDownloadInfo>>, { locked: false }>;
  onDownloadStarted: () => void;
}

function TransferView({ token, info, onDownloadStarted }: TransferViewProps) {
  const { t, i18n } = useTranslation();
  const { instanceName } = useAppearance();
  const phone = useIsMobile();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [announcement, setAnnouncement] = useState('');
  const locale = i18n.language;

  const files: readonly DownloadFile[] = info.files;
  const selection = useMemo(() => files.map((file) => selected.has(file.id)), [files, selected]);
  const selectedCount = selection.filter(Boolean).length;
  const allSelected = files.length > 0 && selectedCount === files.length;

  const toggle = (id: string, on: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const started = () => {
    setAnnouncement('');
    // Re-set after a tick so repeated clicks are announced again.
    window.setTimeout(() => setAnnouncement(t('download.started')), 50);
    onDownloadStarted();
  };

  const remaining = info.maxDownloads === null ? null : info.maxDownloads - info.downloadCount;
  const sender = info.senderName ?? instanceName;
  const lowDownloads = (left: number) => (
    <Alert className="mb-4">
      <AlertTriangle aria-hidden="true" />
      <AlertDescription>
        {left <= 0
          ? t('download.limitNone')
          : left === 1
            ? t('download.limitLast')
            : t('download.limitSoon', { remaining: left })}
      </AlertDescription>
    </Alert>
  );
  const availability =
    info.expiresAt === null
      ? t('download.expiresNever')
      : t('download.expires', {
          date: formatDateTime(info.expiresAt, locale),
          relative: formatRelative(info.expiresAt, locale),
        });
  const selectAll = (on: boolean) =>
    setSelected(on ? new Set(files.map((file) => file.id)) : new Set());

  if (phone) {
    return (
      <PhoneTransferView
        token={token}
        sender={sender}
        title={info.title ?? t('download.untitled')}
        message={info.message}
        availability={availability}
        // The bar at the bottom already says how many are left.
        warning={remaining !== null && remaining <= 1 ? lowDownloads(remaining) : null}
        files={files}
        totalBytes={info.totalBytes}
        maxDownloads={info.maxDownloads}
        remaining={remaining}
        selected={selected}
        onToggle={toggle}
        onSelectAll={selectAll}
        onStarted={started}
        announcement={announcement}
      />
    );
  }

  return (
    <PublicCard width="page">
      <div className="grid gap-x-18 gap-y-10 lg:grid-cols-[minmax(0,25rem)_minmax(0,1fr)] lg:items-start">
        <div className="min-w-0 lg:sticky lg:top-8">
          <p className="text-muted-foreground mb-1 text-[0.9375rem]">
            {t('download.sentBy', { name: sender })}
          </p>
          <PageHeader title={info.title ?? t('download.untitled')} className="mb-3" large />
          {info.message ? (
            <section aria-label={t('download.messageLabel')}>
              <p className="text-base break-words whitespace-pre-wrap">{info.message}</p>
            </section>
          ) : null}

          <div className="mt-7 space-y-2">
            <Button asChild className="h-13 w-full text-base font-semibold" onClick={started}>
              <a href={downloadZipUrl(token)} download>
                <Download aria-hidden="true" />
                {t('download.zip.allShort')}{' '}
                <span className="text-sm font-normal tabular-nums">
                  {formatBytes(info.totalBytes, locale)}
                </span>
              </a>
            </Button>
            {selectedCount > 0 ? (
              <Button asChild variant="outline" className="h-12 w-full" onClick={started}>
                <a href={downloadZipUrl(token, selection)} download>
                  <Download aria-hidden="true" />
                  {t('download.zip.some', { count: selectedCount })}{' '}
                  <span className="font-normal tabular-nums">
                    {formatBytes(
                      files.reduce(
                        (sum, file) => sum + (selected.has(file.id) ? file.sizeBytes : 0),
                        0,
                      ),
                      locale,
                    )}
                  </span>
                </a>
              </Button>
            ) : null}
          </div>
          <p role="status" className="mt-2 text-sm font-medium">
            {announcement}
          </p>
          {remaining !== null && remaining <= LOW_DOWNLOADS_THRESHOLD
            ? lowDownloads(remaining)
            : null}

          <Facts>
            {info.expiresAt === null ? (
              <Fact label={t('download.availability')}>{availability}</Fact>
            ) : (
              <Fact label={t('download.availableUntil')}>
                {formatDateTime(info.expiresAt, locale)}{' '}
                <span className="text-muted-foreground">
                  ({formatRelative(info.expiresAt, locale)})
                </span>
              </Fact>
            )}
            <Fact label={t('download.counter')}>
              {info.maxDownloads === null
                ? t('download.counterOnly', { count: info.downloadCount })
                : t('download.counterOf', { count: info.downloadCount, max: info.maxDownloads })}
            </Fact>
          </Facts>
          <p className="text-muted-foreground mt-4 text-sm">{t('download.attachmentNote')}</p>
        </div>

        <section aria-labelledby="download-files-heading" className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-x-3 border-b">
            <h2 id="download-files-heading" className="text-base font-semibold">
              {t('common.units.files', { count: files.length })}
            </h2>
            {files.length > 1 ? (
              <div className="flex min-h-11 items-center gap-3">
                <Checkbox
                  id="download-select-all"
                  checked={allSelected ? true : selectedCount > 0 ? 'indeterminate' : false}
                  onCheckedChange={(checked) => selectAll(checked === true)}
                />
                <Label
                  htmlFor="download-select-all"
                  className="min-h-11 py-3 text-[0.9375rem] font-normal"
                >
                  {t('download.files.selectAll')}
                </Label>
              </div>
            ) : null}
          </div>

          <FileTree
            files={files}
            fileRowClassName="flex min-h-14 items-center gap-3"
            renderFile={(file, folder) => {
              const checkId = `download-file-${file.id}`;
              const size = formatBytes(file.sizeBytes, locale);
              const name = displayPath(file.path, file.name);
              return (
                <>
                  {files.length > 1 ? (
                    <Checkbox
                      id={checkId}
                      checked={selected.has(file.id)}
                      onCheckedChange={(checked) => toggle(file.id, checked === true)}
                      aria-label={t('download.files.selectFile', { name })}
                    />
                  ) : null}
                  <Label
                    htmlFor={checkId}
                    className="block min-h-11 min-w-0 flex-1 py-3 text-[0.9375rem] leading-snug font-normal [overflow-wrap:anywhere]"
                    aria-hidden="true"
                  >
                    {file.name}
                    {folder ? (
                      <span className="text-muted-foreground text-sm"> {folder}</span>
                    ) : null}
                  </Label>
                  <span className="text-muted-foreground shrink-0 text-sm tabular-nums">
                    {size}
                  </span>
                  <Button asChild variant="ghost" size="icon" className="-mr-3" onClick={started}>
                    <a
                      href={downloadFileUrl(token, file.id)}
                      download
                      aria-label={t('download.files.downloadNamed', { name, size })}
                    >
                      <Download aria-hidden="true" />
                    </a>
                  </Button>
                </>
              );
            }}
          />
          <p className="sr-only" aria-live="polite">
            {selectedCount > 0 ? t('download.files.selectedCount', { count: selectedCount }) : ''}
          </p>
        </section>
      </div>
    </PublicCard>
  );
}

export default function DownloadPage() {
  const { t } = useTranslation();
  const { token = '' } = useParams();
  const queryClient = useQueryClient();
  const timer = useRef<number | undefined>(undefined);

  const query = useQuery({
    queryKey: queryKeys.download(token),
    queryFn: ({ signal }) => getDownloadInfo(token, signal),
    enabled: token !== '',
    retry: false,
    staleTime: 0,
    // A failed answer would take the place of the files.
    refetchOnWindowFocus: false,
  });

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const refetch = () => queryClient.invalidateQueries({ queryKey: queryKeys.download(token) });
  const refetchSoon = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void refetch(), REFETCH_DELAY_MS);
  };

  if (query.isError) {
    return <ErrorView error={query.error} onRetry={() => void query.refetch()} />;
  }
  if (!query.data) {
    return (
      <PublicCard width="default">
        <PageHeader title={t('download.title')} />
        <LoadingState label={t('download.loading')} variant="skeleton" />
      </PublicCard>
    );
  }
  if (query.data.locked) {
    return <UnlockView token={token} expiresAt={query.data.expiresAt} onUnlocked={refetch} />;
  }
  return <TransferView token={token} info={query.data} onDownloadStarted={refetchSoon} />;
}
