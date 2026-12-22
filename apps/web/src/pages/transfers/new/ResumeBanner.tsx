import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, CircleDashed } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { matchPickedFiles, splitDraftFiles, type DraftFile } from '@/features/upload/draft';
import { pickedFromInput } from '@/features/upload/folders';
import type { UploadItem } from '@/features/upload/runner';
import type { PickedFile } from '@/features/upload/types';
import { isApiError } from '@/lib/api/client';
import { formatBytes } from '@/lib/format';
import { notifyError, notifySuccess } from '@/lib/toast';
import { errorMessage } from '@/lib/errors';

interface ResumeBannerProps<T extends { files: DraftFile[] }> {
  draft: T;
  /** Cache key of the draft status query. */
  queryKey: readonly unknown[];
  /** Reads what the server holds for the draft (a transfer or a submission). */
  load: () => Promise<{
    status: string;
    files: { name: string; path: string; sizeBytes: number }[];
    uploads: { fileName: string; path: string; totalSize: number; status: string }[];
  }>;
  /** Deletes the draft on the server; `TRANSFER_NOT_FOUND` counts as done. */
  remove: () => Promise<unknown>;
  /** Forgets the stored draft (it is gone, or the user discarded it). */
  onForget: () => void;
  /** The draft is gone (deleted, expired, already finalized): forget it. */
  onGone: () => void;
  onDiscarded: () => void;
  onResume: (draft: T, items: UploadItem[]) => void;
  /** Texts of the banner (default: the transfer wording). */
  title?: string;
  description?: string;
}

/**
 * "An upload was interrupted": lists which files the server already has and asks to reselect the
 * missing ones (the browser cannot reopen files by itself). tus then continues from the stored
 * offset thanks to the draft-bound fingerprint.
 */
export function ResumeBanner<T extends { files: DraftFile[] }>({
  draft,
  queryKey,
  load,
  remove,
  onForget,
  onGone,
  onDiscarded,
  onResume,
  title,
  description,
}: ResumeBannerProps<T>) {
  const { t, i18n } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  /** Everything picked so far: files and folders can be chosen in separate steps. */
  const pickedRef = useRef<PickedFile[]>([]);
  const [missing, setMissing] = useState<string[]>([]);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const query = useQuery({
    queryKey,
    queryFn: load,
    retry: false,
  });

  const gone =
    (isApiError(query.error) && query.error.status === 404) ||
    (query.data !== undefined && query.data.status !== 'uploading');
  useEffect(() => {
    if (gone) {
      onForget();
      onGone();
    }
  }, [gone, onForget, onGone]);

  const rows = useMemo(
    () =>
      query.data
        ? splitDraftFiles(draft.files, [
            ...query.data.files.map((f) => ({ name: f.name, size: f.sizeBytes, path: f.path })),
            // Fully received and waiting for encryption: sending them again would duplicate them.
            ...query.data.uploads
              .filter((u) => u.status === 'processing')
              .map((u) => ({ name: u.fileName, size: u.totalSize, path: u.path })),
          ])
        : [],
    [draft.files, query.data],
  );
  const pending = rows.filter((row) => !row.done).map((row) => row.item);

  if (!query.data || gone) return null;

  const buildItems = (matches: (PickedFile | null)[]): UploadItem[] => {
    let next = 0;
    return rows.map((row) => ({
      name: row.item.name,
      size: row.item.size,
      path: row.item.path,
      file: row.done ? null : (matches[next++]?.file ?? null),
    }));
  };

  const handlePicked = (picked: PickedFile[]) => {
    pickedRef.current = [...pickedRef.current, ...picked];
    const { matches, missing: notFound } = matchPickedFiles(pending, pickedRef.current);
    if (notFound.length > 0) {
      setMissing(notFound.map((f) => (f.path ? `${f.path}/${f.name}` : f.name)));
      return;
    }
    setMissing([]);
    onResume(draft, buildItems(matches));
  };

  const discard = async () => {
    try {
      await remove();
    } catch (error) {
      if (!(isApiError(error) && error.status === 404)) {
        notifyError(errorMessage(t, error));
        throw error;
      }
    }
    onForget();
    notifySuccess(t('transfers.resume.discarded'));
    onDiscarded();
  };

  return (
    <Alert className="mb-6" role="region" aria-labelledby="resume-title">
      <AlertTriangle aria-hidden="true" />
      <AlertTitle id="resume-title">{title ?? t('transfers.resume.title')}</AlertTitle>
      <AlertDescription className="space-y-3">
        <p>{description ?? t('transfers.resume.description')}</p>
        <ul className="space-y-1">
          {rows.map((row, index) => (
            <li
              key={`${index}-${row.item.path}-${row.item.name}`}
              className="flex items-start gap-2 text-sm"
            >
              {row.done ? (
                <CheckCircle2 aria-hidden="true" className="text-primary mt-0.5 size-4 shrink-0" />
              ) : (
                <CircleDashed aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              )}
              <span className="min-w-0 break-all">
                {row.item.path ? `${row.item.path}/` : ''}
                {row.item.name}{' '}
                <span className="text-muted-foreground font-mono text-xs">
                  {formatBytes(row.item.size, i18n.language)}
                </span>{' '}
                <span className="text-muted-foreground">
                  — {t(row.done ? 'transfers.resume.uploaded' : 'transfers.resume.toSelect')}
                </span>
              </span>
            </li>
          ))}
        </ul>
        {missing.length > 0 ? (
          <p role="alert" className="text-destructive text-sm">
            {t('transfers.resume.missing', { files: missing.join(', ') })}
          </p>
        ) : null}
        <input
          ref={inputRef}
          type="file"
          name="resume-files"
          multiple
          hidden
          tabIndex={-1}
          data-testid="resume-input"
          onChange={(event) => {
            const files = pickedFromInput(event.target.files, false);
            event.target.value = '';
            handlePicked(files);
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          name="resume-folder"
          multiple
          hidden
          tabIndex={-1}
          data-testid="resume-folder-input"
          {...{ webkitdirectory: '' }}
          onChange={(event) => {
            const files = pickedFromInput(event.target.files, true);
            event.target.value = '';
            handlePicked(files);
          }}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            onClick={() => (pending.length > 0 ? inputRef.current?.click() : handlePicked([]))}
          >
            {pending.length > 0
              ? t('transfers.resume.selectAndResume')
              : t('transfers.resume.resume')}
          </Button>
          {pending.some((item) => item.path) ? (
            <Button type="button" variant="outline" onClick={() => folderInputRef.current?.click()}>
              {t('transfers.resume.selectFolder')}
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={() => setConfirmDiscard(true)}>
            {t('transfers.resume.discard')}
          </Button>
        </div>
      </AlertDescription>
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title={t('transfers.resume.discardTitle')}
        description={t('transfers.resume.discardDescription')}
        confirmLabel={t('transfers.resume.discard')}
        destructive
        onConfirm={discard}
      />
    </Alert>
  );
}
