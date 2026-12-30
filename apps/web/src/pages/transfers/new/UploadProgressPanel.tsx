import { matchPickedFiles } from '@/features/upload/draft';
import { displayPath, pickedFromInput, type NativePicker } from '@/features/upload/folders';
import { AlertCircle, CheckCircle2, Loader2, Pause, Play, X } from 'lucide-react';
import type { TFunction } from 'i18next';
import { memo, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { PAGE_BOUND_PHASES } from '@/features/upload/useUploadSession';
import { LeaveUploadGuard } from './LeaveUploadGuard';
import { Notice } from '@/components/common/Notice';
import { useAppWifi } from '@/hooks/use-app-wifi';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { isApiError } from '@/lib/api/client';
import { errorMessage } from '@/lib/errors';
import { formatBytes, formatDuration, formatSpeed } from '@/lib/format';
import { etaSeconds, percentOf } from '@/features/upload/metrics';
import {
  sentBytes,
  totalBytes,
  type FileStatus,
  type PickedFile,
  type UploadFileState,
  type UploadSessionState,
} from '@/features/upload/types';

interface UploadProgressPanelProps {
  state: UploadSessionState;
  onPause: () => void;
  onResume: () => void;
  onCancel: () => void | Promise<void>;
  /** `picked`: the failed files that had to be chosen again, in order. */
  onRetry: (picked?: readonly PickedFile[]) => void;
  /** Return to the form keeping what was typed (only when no draft exists yet). */
  onBack: () => void;
  /** Move focus to the heading when the panel appears (step change for screen readers). */
  focusOnMount?: boolean;
  /** The upload goes on without this page (Android app): nothing asks to stay on it. */
  background?: boolean;
  /** Picker of the Android app, to choose failed files again. */
  nativePick?: NativePicker | undefined;
}

/** Message for a polite live region: announced every 10% step, on file completion and on errors. */
export function useProgressAnnouncement(state: UploadSessionState): string {
  const { t } = useTranslation();
  const [message, setMessage] = useState('');
  const last = useRef({ step: -1, phase: state.phase, uploaded: new Set<string>() });
  const total = totalBytes(state);
  const percent = percentOf(sentBytes(state), total);
  const { phase, files } = state;

  useEffect(() => {
    const prev = last.current;
    const uploaded = files.filter((f) => f.status === 'uploaded' || f.status === 'ready');
    // Files are sent in parallel and may complete in any order.
    const justUploaded = uploaded.filter((f) => !prev.uploaded.has(f.key)).at(-1);
    let next: string | null = null;
    if (phase !== prev.phase) {
      const key = {
        creating: 'creating',
        uploading: 'resumed',
        paused: 'paused',
        processing: 'processing',
        finalizing: 'finalizing',
        done: 'done',
        error: 'error',
        idle: null,
      }[phase];
      if (key && !(phase === 'uploading' && prev.phase !== 'paused')) {
        next = t(`transfers.progress.announce.${key}`);
      }
    } else if (justUploaded) {
      next = t('transfers.progress.announce.fileDone', { name: justUploaded.name });
    } else if (phase === 'uploading') {
      const step = Math.floor(percent / 10);
      if (step > prev.step && step > 0 && step < 10) {
        next = t('transfers.progress.announce.percent', { percent: step * 10 });
      }
    }
    if (phase === 'uploading') prev.step = Math.max(prev.step, Math.floor(percent / 10));
    prev.phase = phase;
    prev.uploaded = new Set(uploaded.map((f) => f.key));
    if (next) setMessage(next);
  }, [phase, files, percent, t]);

  return message;
}

function fileStatusKey(status: FileStatus, phase: UploadSessionState['phase']): string {
  if (status === 'uploaded') return phase === 'processing' ? 'encrypting' : 'uploaded';
  return status;
}

/**
 * One file of the list. Memoised, and its layout is skipped while it is off screen: there can be
 * thousands of rows and several progress events per second, each about a single file.
 */
const FileRow = memo(function FileRow({
  file,
  statusKey,
  locale,
  t,
}: {
  file: UploadFileState;
  statusKey: string;
  locale: string;
  t: TFunction;
}) {
  const percent = file.status === 'queued' ? 0 : percentOf(file.sent, file.size);
  return (
    <li className="space-y-1.5 px-3 py-2.5 [contain-intrinsic-size:auto_3.75rem] [content-visibility:auto]">
      <div className="flex items-start justify-between gap-3">
        <span className="min-w-0 text-sm break-all">{displayPath(file.path, file.name)}</span>
        <span className="text-muted-foreground shrink-0 font-mono text-xs">
          {formatBytes(file.size, locale)}
        </span>
      </div>
      <div className="flex items-center gap-2 text-xs">
        {file.status === 'uploaded' || file.status === 'ready' ? (
          <CheckCircle2 aria-hidden="true" className="text-primary size-3.5" />
        ) : file.status === 'error' ? (
          <AlertCircle aria-hidden="true" className="text-destructive size-3.5" />
        ) : null}
        <span className={file.status === 'error' ? 'text-destructive' : 'text-muted-foreground'}>
          {t(`transfers.progress.file.${statusKey}`)}
          {file.status === 'uploading' ? ` · ${percent}%` : ''}
        </span>
      </div>
      {file.status === 'uploading' ? (
        <Progress
          value={percent}
          aria-label={t('transfers.progress.fileProgress', { name: file.name })}
          aria-valuetext={`${percent}%`}
          className="h-1.5"
        />
      ) : null}
    </li>
  );
});

/**
 * Retry when some failed files were sent in an earlier visit: the browser cannot reopen them, so
 * they are chosen again (files and folders can be picked in separate steps).
 */
function PickAgain({
  files,
  onPicked,
  nativePick,
}: {
  files: UploadFileState[];
  onPicked: (picked: readonly PickedFile[]) => void;
  nativePick?: NativePicker | undefined;
}) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const pickedRef = useRef<PickedFile[]>([]);
  const [missing, setMissing] = useState<string[]>([]);

  const [unreadable, setUnreadable] = useState<string[]>([]);

  const add = (picked: PickedFile[]) => {
    pickedRef.current = [...pickedRef.current, ...picked];
    const result = matchPickedFiles(files, pickedRef.current);
    setMissing(result.missing.map((f) => displayPath(f.path ?? '', f.name)));
    if (result.missing.length === 0) onPicked(result.matches.filter((match) => match !== null));
  };

  const addFromInput = (input: HTMLInputElement, folder: boolean) => {
    const picked = pickedFromInput(input.files, folder);
    input.value = '';
    add(picked);
  };

  const choose = (kind: 'files' | 'folder') => {
    if (nativePick) {
      void nativePick(kind).then((result) => {
        setUnreadable(result.unreadable);
        if (result.files.length > 0) add(result.files);
      });
    } else {
      (kind === 'files' ? inputRef : folderRef).current?.click();
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm">
        {t(nativePick ? 'transfers.progress.pickAgainApp' : 'transfers.progress.pickAgain', {
          files: files.map((f) => displayPath(f.path, f.name)).join(', '),
        })}
      </p>
      {missing.length > 0 ? (
        <p role="alert" className="text-destructive text-sm">
          {t('transfers.resume.missing', { files: missing.join(', ') })}
        </p>
      ) : null}
      {unreadable.length > 0 ? (
        <p role="alert" className="text-destructive text-sm break-words">
          {t('transfers.new.unreadable', { count: unreadable.length })} {unreadable.join(', ')}
        </p>
      ) : null}
      <input
        ref={inputRef}
        type="file"
        name="retry-files"
        multiple
        hidden
        tabIndex={-1}
        data-testid="retry-input"
        onChange={(event) => addFromInput(event.target, false)}
      />
      <input
        ref={folderRef}
        type="file"
        name="retry-folder"
        multiple
        hidden
        tabIndex={-1}
        {...{ webkitdirectory: '' }}
        onChange={(event) => addFromInput(event.target, true)}
      />
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={() => choose('files')}>
          {t('transfers.resume.selectAndResume')}
        </Button>
        {files.some((file) => file.path) ? (
          <Button type="button" variant="outline" onClick={() => choose('folder')}>
            {t('transfers.resume.selectFolder')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Progress of a running transfer: total bar, per-file rows, controls and the error state. */
export function UploadProgressPanel({
  state,
  onPause,
  onResume,
  onCancel,
  onRetry,
  onBack,
  focusOnMount = false,
  background = false,
  nativePick,
}: UploadProgressPanelProps) {
  const { t, i18n } = useTranslation();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const wifi = useAppWifi();
  const announcement = useProgressAnnouncement(state);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnMount) heading.current?.focus({ preventScroll: true });
  }, [focusOnMount]);
  const total = totalBytes(state);
  const sent = sentBytes(state);
  const percent = state.phase === 'done' ? 100 : percentOf(sent, total);
  const uploading = state.phase === 'uploading';
  const eta = uploading ? etaSeconds(sent, total, state.speed) : null;
  const locale = i18n.language;

  const sizes = `${formatBytes(sent, locale)} / ${formatBytes(total, locale)}`;
  const valueText = [
    `${percent}%`,
    t('transfers.progress.ofTotal', {
      sent: formatBytes(sent, locale),
      total: formatBytes(total, locale),
    }),
    eta !== null && eta > 0
      ? t('transfers.progress.etaText', { time: formatDuration(eta, locale) })
      : null,
  ]
    .filter(Boolean)
    .join(', ');

  const headingKey = {
    creating: 'creating',
    uploading: 'uploading',
    paused: 'paused',
    processing: 'processing',
    finalizing: 'finalizing',
    done: 'finalizing',
    error: 'error',
    idle: 'creating',
  }[state.phase];

  const busy =
    state.phase === 'processing' || state.phase === 'finalizing' || state.phase === 'creating';
  const canControl = state.phase === 'uploading' || state.phase === 'paused';
  // The app holds the files back on mobile data, before the draft too.
  const waitingForWifi =
    wifi?.waiting === true && (state.phase === 'creating' || state.phase === 'uploading');
  const hasDraft = state.transferId !== null;
  const toPick =
    state.phase === 'error' ? state.files.filter((f) => f.status === 'error' && f.needsPick) : [];
  const rateLimitedFor = isApiError(state.error) ? state.error.retryAfter : undefined;

  return (
    <section aria-labelledby="progress-heading" className="space-y-5">
      <div className="flex items-center gap-2">
        {busy ? (
          <Loader2 aria-hidden="true" className="size-5 shrink-0 motion-safe:animate-spin" />
        ) : state.phase === 'error' ? (
          <AlertCircle aria-hidden="true" className="text-destructive size-5 shrink-0" />
        ) : null}
        <h2
          id="progress-heading"
          ref={heading}
          tabIndex={-1}
          className="text-base font-semibold outline-none"
        >
          {t(`transfers.progress.heading.${headingKey}`)}
        </h2>
      </div>

      {state.phase === 'error' ? (
        <Alert variant="destructive" role="alert">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>{t('transfers.progress.errorTitle')}</AlertTitle>
          <AlertDescription>
            {nativePick && toPick.length > 0
              ? t('transfers.progress.filesGone')
              : errorMessage(t, state.error)}
            {rateLimitedFor ? ` ${t('errors.retryAfterSeconds', { count: rateLimitedFor })}` : ''}
          </AlertDescription>
        </Alert>
      ) : null}

      {waitingForWifi ? (
        <Notice tone="info" title={t('transfers.progress.wifi.title')}>
          <p>{t('transfers.progress.wifi.text')}</p>
          <Button type="button" variant="outline" onClick={() => wifi.enable(false)}>
            {t('transfers.progress.wifi.useMobile')}
          </Button>
        </Notice>
      ) : null}

      <div className="space-y-2">
        <Progress
          value={percent}
          aria-label={t('transfers.progress.total')}
          aria-valuetext={valueText}
          className="h-3"
        />
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
          <span className="font-mono">
            {percent}% · {sizes}
          </span>
          {uploading ? (
            <span className="text-muted-foreground font-mono text-xs">
              {state.speed > 0 ? formatSpeed(state.speed, locale) : '—'}
              {' · '}
              {eta !== null
                ? t('transfers.progress.eta', { time: formatDuration(eta, locale) })
                : '—'}
            </span>
          ) : null}
        </div>
      </div>

      <ul
        className="divide-border border-border divide-y rounded-lg border"
        aria-label={t('transfers.new.selectedFiles')}
      >
        {state.files.map((file) => (
          <FileRow
            key={file.key}
            file={file}
            statusKey={fileStatusKey(file.status, state.phase)}
            locale={locale}
            t={t}
          />
        ))}
      </ul>

      {background && (busy || uploading) ? (
        <p className="text-muted-foreground text-sm">{t('transfers.progress.background')}</p>
      ) : null}

      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {toPick.length > 0 ? (
        <PickAgain files={toPick} onPicked={onRetry} nativePick={nativePick} />
      ) : null}

      <div className="flex flex-wrap gap-2">
        {state.phase === 'error' ? (
          <>
            {toPick.length === 0 ? (
              <Button type="button" onClick={() => onRetry()}>
                {t('common.actions.retry')}
              </Button>
            ) : null}
            {hasDraft ? (
              <Button type="button" variant="outline" onClick={() => setConfirmCancel(true)}>
                {t('transfers.progress.discard')}
              </Button>
            ) : (
              <Button type="button" variant="outline" onClick={onBack}>
                {t('transfers.progress.backToForm')}
              </Button>
            )}
          </>
        ) : null}
        {canControl || waitingForWifi ? (
          <>
            {state.phase === 'paused' ? (
              <Button type="button" onClick={onResume}>
                <Play aria-hidden="true" />
                {t('transfers.progress.resume')}
              </Button>
            ) : (
              <Button type="button" variant="outline" onClick={onPause}>
                <Pause aria-hidden="true" />
                {t('transfers.progress.pause')}
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setConfirmCancel(true)}>
              <X aria-hidden="true" />
              {t('common.actions.cancel')}
            </Button>
          </>
        ) : null}
      </div>

      {background ? null : <LeaveUploadGuard active={PAGE_BOUND_PHASES.has(state.phase)} />}
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title={t('transfers.progress.cancelTitle')}
        description={t('transfers.progress.cancelDescription')}
        confirmLabel={t('transfers.progress.cancelConfirm')}
        cancelLabel={t('transfers.progress.cancelKeep')}
        destructive
        onConfirm={onCancel}
      />
    </section>
  );
}
