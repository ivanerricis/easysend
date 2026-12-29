import type { CreateTransferInput } from '@/lib/api/transfers';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { deleteTransfer, finalizeTransfer, getTransfer, createTransfer } from '@/lib/api/transfers';
import { nativeApp } from '@/lib/native-app';
import { TransferRunner, type RunParams, type RunnerDeps, type UploadItem } from './runner';
import { createFileUpload } from './tus-file';
import { useNativeUploadSession, type NativeSessionOptions } from './useNativeUploadSession';
import { initialSessionState, sessionReducer, type PickedFile, type RunnerEvent } from './types';

const defaultDeps: RunnerDeps<CreateTransferInput> = {
  createTransfer,
  getTransfer,
  finalizeTransfer,
  deleteTransfer,
  createUpload: createFileUpload,
};

const ACTIVE_PHASES: ReadonlySet<string> = new Set([
  'creating',
  'uploading',
  'paused',
  'processing',
  'finalizing',
]);

/** Phases that stop when the page goes away (see `TransferRunner.suspend`). */
export const PAGE_BOUND_PHASES: ReadonlySet<string> = new Set(['creating', 'uploading', 'paused']);

/** `onEvent` receives every runner event (the page persists the draft on `transfer`). */
interface Options<C> extends NativeSessionOptions {
  /** Replaces the real API / tus (submissions, tests). */
  deps?: Partial<RunnerDeps<C>>;
}

/**
 * Upload session: state machine idle → creating → uploading ⇄ paused → processing →
 * finalizing → done / error, driven by a `TransferRunner`, or by the Android app when it shows the
 * page. Sessions with their own `deps` (submissions) always run in the page.
 */
export function useUploadSession<C = CreateTransferInput>(options: Options<C> = {}) {
  const [app] = useState(() => (options.deps ? null : nativeApp()));
  // Both are always called (rules of hooks): the one not in use stays idle.
  const web = useWebUploadSession<C>(options);
  const native = useNativeUploadSession<C>(app, options);
  return app ? native : web;
}

function useWebUploadSession<C>(options: Options<C>) {
  const [state, dispatch] = useReducer(sessionReducer, initialSessionState);
  const stateRef = useRef(state);
  const runnerRef = useRef<TransferRunner<C> | null>(null);
  const paramsRef = useRef<RunParams<C> | null>(null);
  const optionsRef = useRef(options);

  // Refs follow the latest render; they are only read from callbacks, never during render.
  useEffect(() => {
    stateRef.current = state;
    optionsRef.current = options;
  });

  // Nobody can see, pause or cancel an upload whose page is gone: it must not go on.
  useEffect(() => () => runnerRef.current?.suspend(), []);

  const launch = useCallback((params: RunParams<C>) => {
    paramsRef.current = params;
    const runner = new TransferRunner<C>(
      // Callers of a non-default `C` (submissions) provide every dependency.
      { ...(defaultDeps as unknown as RunnerDeps<C>), ...optionsRef.current.deps },
      (event: RunnerEvent) => {
        if (runnerRef.current !== runner) return;
        dispatch(event);
        optionsRef.current.onEvent?.(event);
      },
    );
    runnerRef.current = runner;
    void runner.run(params);
  }, []);

  const start = useCallback((params: RunParams<C>) => launch(params), [launch]);

  const pause = useCallback(() => runnerRef.current?.pause(), []);
  const resume = useCallback(() => runnerRef.current?.resume(), []);

  const reset = useCallback(() => {
    runnerRef.current = null;
    paramsRef.current = null;
    dispatch({ type: 'reset' });
  }, []);

  const cancel = useCallback(async () => {
    const runner = runnerRef.current;
    runnerRef.current = null;
    paramsRef.current = null;
    dispatch({ type: 'reset' });
    await runner?.cancel();
  }, []);

  /**
   * Continues after an error: files already received are skipped, the draft is reused. `picked`
   * holds the failed files the browser no longer had (`needsPick`), in their order.
   */
  const retry = useCallback(
    (picked: readonly PickedFile[] = []) => {
      const params = paramsRef.current;
      if (!params) return;
      const current = stateRef.current;
      const again = [...picked];
      const items: UploadItem[] = params.files.map((item, index) => {
        const status = current.files[index]?.status;
        const file = item.file ?? (status === 'error' ? (again.shift()?.file ?? null) : null);
        return { ...item, file, uploaded: status === 'uploaded' || status === 'ready' };
      });
      launch({ ...params, transferId: current.transferId ?? params.transferId, files: items });
    },
    [launch],
  );

  // Warn before closing the tab while a transfer is in progress.
  const active = ACTIVE_PHASES.has(state.phase);
  useEffect(() => {
    if (!active) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [active]);

  return { state, busy: null, start, pause, resume, cancel, retry, reset };
}
