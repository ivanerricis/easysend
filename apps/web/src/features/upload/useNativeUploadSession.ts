/**
 * The upload session inside the Android app: the app owns the upload, which goes on without the
 * page, and the page only shows it (see `apps/android/PROTOCOL.md`).
 */
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  NativeFile,
  toApiError,
  type AppBusy,
  type AppRunnerEvent,
  type NativeApp,
} from '@/lib/native-app';
import { isApiError } from '@/lib/api/client';
import { pickedFromApp } from './folders';
import type { RunParams } from './runner';
import {
  initialSessionState,
  sessionReducer,
  type PickedFile,
  type RunnerEvent,
  type UploadSessionState,
} from './types';

export interface NativeSessionOptions {
  /** `replayed`: told again because the page was opened, not happening now. */
  onEvent?: ((event: RunnerEvent, replayed?: boolean) => void) | undefined;
  /** Files that arrived from the Share menu, once `ready`. */
  onShared?: ((files: PickedFile[]) => void) | undefined;
  /** Signed-in user: the app shows an upload only to the one who started it. */
  user?: string | undefined;
  /** Token of the upload request the page is about; the app then sends without an account. */
  request?: string | undefined;
  /** The page can take shared files (it knows its limits). */
  ready?: boolean | undefined;
}

const toRunnerEvent = (event: AppRunnerEvent): RunnerEvent =>
  event.type === 'error' ? { ...event, error: toApiError(event.error) } : event;

/** The web reducer, plus the files the app cannot open any more: they have to be picked again. */
function nativeReducer(state: UploadSessionState, event: RunnerEvent): UploadSessionState {
  const next = sessionReducer(state, event);
  if (event.type !== 'error' || !isApiError(event.error)) return next;
  const lost = event.error.details?.['needsPick'];
  if (!Array.isArray(lost)) return next;
  const indexes = new Set<unknown>(lost);
  return {
    ...next,
    files: next.files.map((file, index) =>
      indexes.has(index) ? { ...file, status: 'error', needsPick: true } : file,
    ),
  };
}

const nativeIds = (files: readonly (File | null)[]): string[] =>
  files.flatMap((file) => (file instanceof NativeFile ? [file.nativeId] : []));

/** Does nothing without an `app`. Same interface as the web session. */
export function useNativeUploadSession<C>(app: NativeApp | null, options: NativeSessionOptions) {
  const [state, dispatch] = useReducer(nativeReducer, initialSessionState);
  const [busy, setBusy] = useState<AppBusy | null>(null);
  const stateRef = useRef(state);
  const optionsRef = useRef(options);
  /** The upload was cancelled or dismissed: what is still on its way about it is dropped. */
  const forgotten = useRef(false);
  const waiting = useRef<PickedFile[]>([]);

  useEffect(() => {
    stateRef.current = state;
    optionsRef.current = options;
  });

  const handOverShared = useCallback(() => {
    const { ready, onShared } = optionsRef.current;
    if (!ready || waiting.current.length === 0) return;
    const files = waiting.current;
    waiting.current = [];
    onShared?.(files);
  }, []);
  const { ready, request } = options;
  useEffect(handOverShared, [ready, handOverShared]);

  useEffect(() => {
    if (!app) return;
    const apply = (received: AppRunnerEvent, replayed: boolean) => {
      const event = toRunnerEvent(received);
      dispatch(event);
      optionsRef.current.onEvent?.(event, replayed);
    };
    const unsubscribe = app.subscribe((message) => {
      if (message.type === 'event') {
        if (message.event.type === 'files') forgotten.current = false;
        if (!forgotten.current) apply(message.event, false);
        return;
      }
      if (message.type !== 'state' && message.type !== 'shared') return;
      if (message.type === 'state') {
        forgotten.current = false;
        dispatch({ type: 'reset' });
        setBusy(message.busy ?? null);
        for (const event of message.events) apply(event, true);
      }
      const shared = message.type === 'state' ? message.shared : message.files;
      waiting.current.push(...pickedFromApp(shared));
      handOverShared();
    });
    app.send(
      request === undefined
        ? { type: 'hello', v: 1, user: optionsRef.current.user ?? '' }
        : { type: 'hello', v: 2, request },
    );
    return () => {
      unsubscribe();
      app.send({ type: 'bye' });
    };
  }, [app, request, handOverShared]);

  const start = useCallback(
    ({ create, files, chunkSize }: RunParams<C>) => {
      const ids = nativeIds(files.map((item) => item.file));
      // Never a transfer with some files silently missing.
      if (ids.length === files.length) {
        app?.send({
          type: 'start',
          ...(request === undefined ? { create } : { submission: { request, body: create } }),
          files: ids,
          chunkSize,
        });
      }
    },
    [app, request],
  );

  const pause = useCallback(() => app?.send({ type: 'pause' }), [app]);
  const resume = useCallback(() => app?.send({ type: 'resume' }), [app]);

  const forget = useCallback(() => {
    forgotten.current = true;
    dispatch({ type: 'reset' });
  }, []);

  const reset = useCallback(() => {
    const { phase } = stateRef.current;
    if (phase === 'done' || phase === 'error') app?.send({ type: 'dismiss' });
    forget();
  }, [app, forget]);

  const cancel = useCallback(() => {
    app?.send({ type: 'cancel' });
    forget();
    return Promise.resolve();
  }, [app, forget]);

  const retry = useCallback(
    (picked: readonly PickedFile[] = []) => {
      const files = nativeIds(picked.map((item) => item.file));
      app?.send({ type: 'retry', ...(files.length > 0 ? { files } : {}) });
    },
    [app],
  );

  return { state, busy, start, pause, resume, cancel, retry, reset };
}
