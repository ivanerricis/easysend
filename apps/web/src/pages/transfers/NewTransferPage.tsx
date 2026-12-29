import { MAX_FILES_PER_TRANSFER_DEFAULT } from '@easysend/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Notice } from '@/components/common/Notice';
import { useSession } from '@/app/providers/SessionProvider';
import { invalidateTransferData, queryKeys } from '@/app/query';
import { AppBusyNotice } from '@/components/common/AppBusyNotice';
import { AppUpdateNotice } from '@/components/common/AppUpdateNotice';
import { FormErrorSummary } from '@/components/common/FormErrorSummary';
import { PageHeader } from '@/components/common/PageHeader';
import { ErrorState, LoadingState } from '@/components/common/States';
import { ActionBar } from '@/components/layout/ActionBar';
import { usePhoneShell } from '@/components/layout/shell-context';
import { Button } from '@/components/ui/button';
import { clearDraft, loadDraft, saveDraft, type DraftRecord } from '@/features/upload/draft';
import { nativePicker, pickedKey, topFolder } from '@/features/upload/folders';
import type { UploadItem } from '@/features/upload/runner';
import type { PickedFile, RunnerEvent } from '@/features/upload/types';
import { useSharedFiles } from '@/features/upload/useSharedFiles';
import { useUploadSession } from '@/features/upload/useUploadSession';
import { isApiError } from '@/lib/api/client';
import { getConfig } from '@/lib/api/me';
import { useMe } from '@/hooks/use-me';
import { deleteTransfer, getTransfer } from '@/lib/api/transfers';
import { formatBytes } from '@/lib/format';
import { nativeApp } from '@/lib/native-app';
import { notifySuccess } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Dropzone } from './new/Dropzone';
import {
  DEFAULT_FORM_VALUES,
  createTransferResolver,
  toCreateRequest,
  type TransferFormValues,
} from './new/form';
import { OptionsFields, commitRecipientInput } from './new/OptionsFields';
import { ResumeBanner } from './new/ResumeBanner';
import { SelectedFiles } from './new/SelectedFiles';
import { FilesTotal, QuotaMeter } from './new/TransferSummary';
import { SuccessPanel } from './new/SuccessPanel';
import { UploadProgressPanel } from './new/UploadProgressPanel';

const CHOOSE_BUTTON_ID = 'choose-files';

export default function NewTransferPage() {
  const { t, i18n } = useTranslation();
  const phone = usePhoneShell();
  const queryClient = useQueryClient();
  const config = useQuery({ queryKey: queryKeys.config, queryFn: getConfig, staleTime: 60_000 });
  const me = useMe();
  const userId = useSession().user?.id ?? ''; // `RequireAuth` guarantees a user
  // Inside the Android app the upload, its files and their storage belong to the app.
  const [app] = useState(nativeApp);
  const pickNative = useMemo(() => (app ? nativePicker(app) : undefined), [app]);

  const [files, setFiles] = useState<PickedFile[]>([]);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [fileNotice, setFileNotice] = useState('');
  const [draft, setDraft] = useState<DraftRecord | null>(() => (app ? null : loadDraft(userId)));
  const filesRef = useRef<PickedFile[]>(files);
  useEffect(() => {
    filesRef.current = files;
  }, [files]);

  const resolver = useMemo(() => createTransferResolver(t), [t]);
  const form = useForm<TransferFormValues>({
    resolver,
    defaultValues: DEFAULT_FORM_VALUES,
    reValidateMode: 'onChange',
  });

  const handleEvent = useCallback(
    (event: RunnerEvent, replayed?: boolean) => {
      if (!app && event.type === 'transfer' && loadDraft(userId)?.transferId !== event.transferId) {
        const current = form.getValues();
        saveDraft({
          userId,
          transferId: event.transferId,
          values: {
            mode: current.mode,
            title: current.title,
            message: current.message,
            recipients: current.mode === 'email' ? current.recipients : [],
            expiresIn: current.expiresIn,
            maxDownloads: current.maxDownloads,
          },
          files: filesRef.current.map(({ file, path }) => ({
            name: file.name,
            size: file.size,
            lastModified: file.lastModified,
            path,
          })),
          createdAt: Date.now(),
        });
      }
      if (event.type === 'done') {
        clearDraft();
        invalidateTransferData(queryClient);
        if (!replayed) notifySuccess(t('transfers.success.toast'));
      }
      // No request of the page failed: ask one, which sends to the login if the session is over.
      if (
        app &&
        event.type === 'error' &&
        isApiError(event.error) &&
        event.error.code === 'UNAUTHENTICATED'
      ) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      }
      if (
        event.type === 'error' &&
        isApiError(event.error) &&
        (event.error.code === 'TRANSFER_NOT_FOUND' ||
          event.error.code === 'TRANSFER_NOT_UPLOADABLE')
      ) {
        clearDraft();
      }
    },
    [app, form, queryClient, t, userId],
  );

  const mode = useWatch({ control: form.control, name: 'mode' });

  const maxFiles = config.data?.limits.maxFilesPerTransfer ?? MAX_FILES_PER_TRANSFER_DEFAULT;
  const maxNameLength = config.data?.limits.maxFilenameLength ?? 255;
  const total = files.reduce((sum, picked) => sum + picked.file.size, 0);
  const remaining =
    me.data && me.data.quotaBytes !== null
      ? Math.max(0, me.data.quotaBytes - me.data.usedBytes)
      : null;
  const overQuota = remaining !== null && total > remaining;

  // Reads the ref, not `files`: the app's picker answers long after the render that opened it.
  const addFiles = (incoming: PickedFile[]) => {
    const current = filesRef.current;
    const known = new Set(current.map(pickedKey));
    const accepted: PickedFile[] = [];
    let duplicates = 0;
    let tooLong = 0;
    let overLimit = 0;
    for (const picked of incoming) {
      const { file } = picked;
      if (known.has(pickedKey(picked))) {
        duplicates += 1;
      } else if (file.name.length > maxNameLength) {
        tooLong += 1;
      } else if (current.length + accepted.length >= maxFiles) {
        overLimit += 1;
      } else {
        known.add(pickedKey(picked));
        accepted.push(picked);
      }
    }
    if (accepted.length > 0) {
      filesRef.current = [...current, ...accepted];
      setFiles(filesRef.current);
    }
    setFilesError(
      overLimit > 0
        ? t('transfers.new.errors.tooManyFiles', { max: maxFiles, count: overLimit })
        : tooLong > 0
          ? t('transfers.new.errors.nameTooLong', { max: maxNameLength, count: tooLong })
          : null,
    );
    const parts = [t('transfers.new.filesAdded', { count: accepted.length })];
    if (duplicates > 0) parts.push(t('transfers.new.duplicatesSkipped', { count: duplicates }));
    setFileNotice(parts.join(' '));
  };

  const session = useUploadSession({
    onEvent: handleEvent,
    onShared: addFiles,
    user: userId,
    ready: config.data !== undefined,
  });
  const { state } = session;

  const { failed: shareFailed, discard: discardShared } = useSharedFiles(
    !app && config.data !== undefined,
    addFiles,
  );

  const removeFile = (index: number) => {
    const name = files[index]?.file.name ?? '';
    setFiles(files.filter((_, i) => i !== index));
    setFileNotice(t('transfers.new.fileRemoved', { name }));
    setFilesError(null);
  };

  const removeFolder = (folder: string) => {
    setFiles(files.filter((picked) => topFolder(picked.path) !== folder));
    setFileNotice(t('transfers.new.folderRemoved', { name: folder }));
    setFilesError(null);
  };

  const resetAll = () => {
    session.reset();
    form.reset(DEFAULT_FORM_VALUES);
    setFiles([]);
    setFilesError(null);
    setFileNotice('');
  };

  const submit = form.handleSubmit((values) => {
    if (!config.data) return;
    if (files.length === 0) {
      setFilesError(t('transfers.new.errors.noFiles'));
      document.getElementById(CHOOSE_BUTTON_ID)?.focus();
      return;
    }
    if (overQuota || session.busy) return;
    // A previous interrupted draft is replaced: drop it from the server too (best effort).
    if (draft) {
      void deleteTransfer(draft.transferId).catch(() => undefined);
      clearDraft();
      setDraft(null);
    }
    setFilesError(null);
    session.start({
      create: toCreateRequest(values),
      files: files.map<UploadItem>(({ file, path }) => ({
        name: file.name,
        size: file.size,
        path,
        file,
      })),
      chunkSize: config.data.chunkSizeBytes,
    });
  });

  const onSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Text typed in the recipients box counts as an added address.
    if (form.getValues('mode') === 'email' && !commitRecipientInput(form, t)) return;
    void submit(event);
  };

  const handleResume = (record: DraftRecord, items: UploadItem[]) => {
    if (!config.data) return;
    form.reset({ ...DEFAULT_FORM_VALUES, ...record.values, recipientInput: '' });
    setDraft(null);
    session.start({
      transferId: record.transferId,
      files: items,
      chunkSize: config.data.chunkSizeBytes,
    });
  };

  const handleCancel = async () => {
    clearDraft();
    await session.cancel();
  };

  // Sent: the copies of the shared files are not needed any more.
  const sent = state.phase === 'done';
  useEffect(() => {
    if (sent) discardShared();
  }, [sent, discardShared]);

  const pageTitle = t('transfers.newTitle');
  const idle = state.phase === 'idle';
  const filled = files.length > 0;

  // An upload of the app can be on screen before the limits: it must not wait for them.
  if (idle && config.isPending) {
    return (
      <>
        <PageHeader title={pageTitle} />
        <LoadingState />
      </>
    );
  }
  // Only when there are no limits at all: they are read again when the connection comes back, and a
  // failure then must not hide a running upload.
  if (idle && !config.data) {
    return (
      <>
        <PageHeader title={pageTitle} />
        <ErrorState error={config.error} onRetry={() => void config.refetch()} />
      </>
    );
  }

  // On phones the chosen files come before the buttons that add more. The order is the DOM order.
  const fileList = (
    <div key="files" className={cn('space-y-2', !phone && !filled && 'sr-only')}>
      <h2 id="files-heading" className="text-base font-semibold">
        {filled ? (
          <FilesTotal count={files.length} bytes={total} />
        ) : (
          t('transfers.new.filesHeading')
        )}
      </h2>
      <SelectedFiles files={files} onRemove={removeFile} onRemoveFolder={removeFolder} />
    </div>
  );
  const dropzone = (
    <Dropzone
      key="dropzone"
      onFiles={addFiles}
      buttonId={CHOOSE_BUTTON_ID}
      hasFiles={filled}
      invalid={filesError !== null}
      describedBy="files-limits"
      nativePick={pickNative}
    />
  );

  return (
    <>
      {/* The new version of the site waits: see `NewVersionReload`. */}
      {filled || !idle ? <span hidden data-keep-page={idle ? 'files' : 'upload'} /> : null}
      <PageHeader
        title={pageTitle}
        description={idle ? t('transfers.new.description') : undefined}
        hideDescriptionOnPhone
        phoneActions={
          remaining !== null ? (
            <span className="text-muted-foreground text-sm">
              {t('transfers.new.free', { size: formatBytes(remaining, i18n.language) })}
            </span>
          ) : null
        }
      />

      {state.phase === 'done' && state.result && 'recipients' in state.result ? (
        <div className="max-w-3xl">
          <SuccessPanel transfer={state.result} onNew={resetAll} />
        </div>
      ) : !idle ? (
        <div className="max-w-3xl">
          <UploadProgressPanel
            state={state}
            onPause={session.pause}
            onResume={session.resume}
            onCancel={handleCancel}
            onRetry={session.retry}
            onBack={() => session.reset()}
            background={app !== null}
            nativePick={pickNative}
          />
        </div>
      ) : config.data ? (
        <>
          <AppUpdateNotice />
          {session.busy ? <AppBusyNotice busy={session.busy} /> : null}
          {draft ? (
            <ResumeBanner
              draft={draft}
              queryKey={queryKeys.transfers.detail(draft.transferId)}
              load={() => getTransfer(draft.transferId)}
              remove={() => deleteTransfer(draft.transferId)}
              onForget={clearDraft}
              onGone={() => setDraft(null)}
              onDiscarded={() => setDraft(null)}
              onResume={handleResume}
            />
          ) : null}
          <form onSubmit={onSubmit} noValidate className="space-y-6">
            {shareFailed && !filled ? (
              <Notice tone="error">{t('transfers.new.errors.shareFailed')}</Notice>
            ) : null}
            <FormErrorSummary
              errors={form.formState.errors}
              submitCount={form.formState.submitCount}
            />
            <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_25rem] xl:items-start xl:gap-10">
              <section aria-labelledby="files-heading" className="flex min-w-0 flex-col gap-4">
                {phone ? [fileList, dropzone] : [dropzone, fileList]}
                <p
                  id="files-limits"
                  className={cn('text-muted-foreground text-sm', filled && 'sr-only')}
                >
                  {t('transfers.new.limits', { max: maxFiles })}
                </p>
                {filesError ? (
                  <p role="alert" className="text-destructive text-sm">
                    {filesError}
                  </p>
                ) : null}
                <p role="status" aria-live="polite" className="sr-only">
                  {fileNotice}
                </p>
              </section>

              <div className="space-y-7 md:rounded-lg md:border md:p-6 xl:sticky xl:top-8">
                <OptionsFields form={form} config={config.data} />
                {overQuota ? (
                  <Notice tone="error">
                    {t('transfers.new.overQuota', {
                      total: formatBytes(total, i18n.language),
                      remaining: formatBytes(remaining ?? 0, i18n.language),
                    })}
                  </Notice>
                ) : null}
                <ActionBar>
                  <Button type="submit" disabled={overQuota || session.busy !== null}>
                    {mode === 'email'
                      ? t('transfers.new.submitEmail')
                      : t('transfers.new.submitLink')}
                  </Button>
                </ActionBar>
                {me.data && !phone ? (
                  <QuotaMeter
                    quotaBytes={me.data.quotaBytes}
                    usedBytes={me.data.usedBytes}
                    selectedBytes={total}
                  />
                ) : null}
              </div>
            </div>
          </form>
        </>
      ) : null}
    </>
  );
}
