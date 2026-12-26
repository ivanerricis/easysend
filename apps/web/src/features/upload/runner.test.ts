import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/client';
import { makeTransferDetail } from './fixtures';
import { TransferRunner, UPLOAD_CONCURRENCY, type RunnerDeps } from './runner';
import type { FileUploadHandle, FileUploadOptions } from './tus-file';
import {
  initialSessionState,
  sentBytes,
  sessionReducer,
  totalBytes,
  type RunnerEvent,
} from './types';

function makeFile(name: string, size: number): File {
  return new File([new Uint8Array(size)], name);
}

interface Harness {
  deps: RunnerDeps;
  events: RunnerEvent[];
  uploads: { options: FileUploadOptions; handle: FileUploadHandle; finish: () => void }[];
  runner: TransferRunner;
}

function setup(overrides: Partial<RunnerDeps> = {}, autoFinish = true): Harness {
  const events: RunnerEvent[] = [];
  const uploads: Harness['uploads'] = [];
  const deps: RunnerDeps = {
    createTransfer: vi.fn(() =>
      Promise.resolve(makeTransferDetail({ id: 'draft1', status: 'uploading' })),
    ),
    getTransfer: vi.fn(() => Promise.resolve(makeTransferDetail({ status: 'uploading' }))),
    finalizeTransfer: vi.fn(() => Promise.resolve(makeTransferDetail({ id: 'draft1' }))),
    deleteTransfer: vi.fn(() => Promise.resolve()),
    createUpload: vi.fn((options: FileUploadOptions) => {
      let resolve!: () => void;
      const promise = new Promise<void>((r) => {
        resolve = r;
      });
      const handle: FileUploadHandle = {
        promise,
        pause: vi.fn(() => Promise.resolve()),
        resume: vi.fn(),
        cancel: vi.fn(() => Promise.resolve()),
      };
      const finish = () => {
        options.onProgress(options.file.size, options.file.size);
        resolve();
      };
      uploads.push({ options, handle, finish });
      if (autoFinish) queueMicrotask(finish);
      return handle;
    }),
    pollIntervalMs: 0,
    progressIntervalMs: 0,
    ...overrides,
  };
  const runner = new TransferRunner(deps, (event) => events.push(event));
  return { deps, events, uploads, runner };
}

const create = { mode: 'link', expiresIn: '1w' } as const;

describe('TransferRunner', () => {
  it('creates the draft, uploads the files in order, waits for encryption and finalizes', async () => {
    const getTransfer = vi
      .fn()
      .mockResolvedValueOnce(
        makeTransferDetail({
          status: 'uploading',
          uploads: [
            {
              id: 'u1',
              fileName: 'a',
              path: '',
              totalSize: 1,
              status: 'processing',
              expiresAt: 4_100_000_000,
            },
          ],
        }),
      )
      .mockResolvedValue(makeTransferDetail({ status: 'uploading' }));
    const h = setup({ getTransfer });
    await h.runner.run({
      create,
      chunkSize: 1000,
      files: [
        { name: 'a.txt', size: 3, path: '', file: makeFile('a.txt', 3) },
        { name: 'b.txt', size: 5, path: '', file: makeFile('b.txt', 5) },
      ],
    });

    expect(h.deps.createTransfer).toHaveBeenCalledWith(create);
    expect(h.uploads.map((u) => u.options.file.name)).toEqual(['a.txt', 'b.txt']);
    expect(h.uploads.every((u) => u.options.transferId === 'draft1')).toBe(true);
    expect(h.uploads[0]?.options.chunkSize).toBe(1000);
    expect(getTransfer).toHaveBeenCalledTimes(2); // one still processing, then clear
    expect(h.deps.finalizeTransfer).toHaveBeenCalledWith('draft1');

    const phases = h.events.flatMap((e) => (e.type === 'phase' ? [e.phase] : []));
    expect(phases).toEqual(['creating', 'uploading', 'processing', 'finalizing']);
    expect(h.events.at(-1)?.type).toBe('done');
  });

  it('reduces to the final state', async () => {
    const h = setup();
    await h.runner.run({
      create,
      chunkSize: 1,
      files: [{ name: 'a.txt', size: 4, path: '', file: makeFile('a.txt', 4) }],
    });
    const state = h.events.reduce(sessionReducer, initialSessionState);
    expect(state.phase).toBe('done');
    expect(state.transferId).toBe('draft1');
    expect(state.files[0]?.status).toBe('ready');
    expect(state.result && 'id' in state.result ? state.result.id : null).toBe('draft1');
  });

  it('skips files the server already has when continuing a draft', async () => {
    const h = setup();
    await h.runner.run({
      transferId: 'draft9',
      chunkSize: 1,
      files: [
        { name: 'done.txt', size: 4, path: '', file: null },
        { name: 'todo.txt', size: 2, path: '', file: makeFile('todo.txt', 2) },
      ],
    });
    expect(h.deps.createTransfer).not.toHaveBeenCalled();
    expect(h.uploads).toHaveLength(1);
    expect(h.uploads[0]?.options.transferId).toBe('draft9');
    const state = h.events.reduce(sessionReducer, initialSessionState);
    expect(state.files.map((f) => f.status)).toEqual(['ready', 'ready']);
  });

  it('announces the files already sent all at once, not one event each', async () => {
    const { runner, events } = setup();
    const files = Array.from({ length: 5 }, (_, i) => ({
      name: `f${i}`,
      size: 10,
      path: '',
      file: null,
      uploaded: true,
    }));
    await runner.run({ transferId: 'draft1', files, chunkSize: 1024 });
    expect(events.filter((event) => event.type === 'fileStatus')).toEqual([]);
    const first = sessionReducer(initialSessionState, events[0]!);
    expect(first.files.every((f) => f.status === 'uploaded' && f.sent === 10)).toBe(true);
  });

  it('asks for the draft less often when it has thousands of files', async () => {
    vi.useFakeTimers();
    try {
      const busy = { uploads: [{ status: 'processing', fileName: 'x', path: '', totalSize: 1 }] };
      const getTransfer = vi.fn(() => Promise.resolve(busy as never));
      const { runner } = setup({ getTransfer, pollIntervalMs: 1500 });
      const files = Array.from({ length: 2000 }, (_, i) => ({
        name: `f${i}`,
        size: 1,
        path: '',
        file: null,
      }));
      void runner.run({ transferId: 'draft1', files, chunkSize: 1024 });
      await vi.advanceTimersByTimeAsync(5900);
      expect(getTransfer).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(200);
      expect(getTransfer).toHaveBeenCalledTimes(2);
      await runner.cancel();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops at the first failing file and reports the error', async () => {
    const error = new ApiError({ status: 413, code: 'QUOTA_EXCEEDED', message: 'no space' });
    const h = setup(
      {
        createUpload: vi.fn(() => ({
          promise: Promise.reject(error),
          pause: vi.fn(() => Promise.resolve()),
          resume: vi.fn(),
          cancel: vi.fn(() => Promise.resolve()),
        })),
        concurrency: 1,
      },
      false,
    );
    await h.runner.run({
      create,
      chunkSize: 1,
      files: [
        { name: 'a.txt', size: 1, path: '', file: makeFile('a.txt', 1) },
        { name: 'b.txt', size: 1, path: '', file: makeFile('b.txt', 1) },
      ],
    });
    expect(h.deps.createUpload).toHaveBeenCalledTimes(1);
    const state = h.events.reduce(sessionReducer, initialSessionState);
    expect(state.phase).toBe('error');
    expect(state.failedPhase).toBe('uploading');
    expect(state.files[0]?.status).toBe('error');
    expect((state.error as ApiError).code).toBe('QUOTA_EXCEEDED');
    expect(h.deps.finalizeTransfer).not.toHaveBeenCalled();
  });

  it('keeps polling finalize while UPLOAD_INCOMPLETE', async () => {
    const incomplete = new ApiError({ status: 409, code: 'UPLOAD_INCOMPLETE', message: 'wait' });
    const finalizeTransfer = vi
      .fn()
      .mockRejectedValueOnce(incomplete)
      .mockRejectedValueOnce(incomplete)
      .mockResolvedValue(makeTransferDetail());
    const h = setup({ finalizeTransfer });
    await h.runner.run({
      create,
      chunkSize: 1,
      files: [{ name: 'a.txt', size: 1, path: '', file: makeFile('a.txt', 1) }],
    });
    expect(finalizeTransfer).toHaveBeenCalledTimes(3);
    expect(h.events.at(-1)?.type).toBe('done');
  });

  it('reports a failing creation as an error without a transfer', async () => {
    const limited = new ApiError({ status: 429, code: 'RATE_LIMITED', message: 'slow down' });
    const h = setup({ createTransfer: vi.fn(() => Promise.reject(limited)) });
    await h.runner.run({
      create,
      chunkSize: 1,
      files: [{ name: 'a.txt', size: 1, path: '', file: makeFile('a.txt', 1) }],
    });
    const state = h.events.reduce(sessionReducer, initialSessionState);
    expect(state.phase).toBe('error');
    expect(state.failedPhase).toBe('creating');
    expect(state.transferId).toBeNull();
  });

  it('pauses between and during files and resumes', async () => {
    const h = setup({ concurrency: 1 }, false);
    const run = h.runner.run({
      create,
      chunkSize: 1,
      files: [
        { name: 'a.txt', size: 2, path: '', file: makeFile('a.txt', 2) },
        { name: 'b.txt', size: 2, path: '', file: makeFile('b.txt', 2) },
      ],
    });
    await vi.waitFor(() => expect(h.uploads).toHaveLength(1));
    h.runner.pause();
    expect(h.uploads[0]?.handle.pause).toHaveBeenCalled();
    h.uploads[0]?.finish();
    await new Promise((r) => setTimeout(r, 10));
    expect(h.uploads).toHaveLength(1); // the next file waits while paused
    h.runner.resume();
    await vi.waitFor(() => expect(h.uploads).toHaveLength(2));
    h.uploads[1]?.finish();
    await run;
    const phases = h.events.flatMap((e) => (e.type === 'phase' ? [e.phase] : []));
    expect(phases).toContain('paused');
    expect(h.events.at(-1)?.type).toBe('done');
  });

  it('cancel aborts the current upload and deletes the draft', async () => {
    const h = setup({}, false);
    const run = h.runner.run({
      create,
      chunkSize: 1,
      files: [{ name: 'a.txt', size: 2, path: '', file: makeFile('a.txt', 2) }],
    });
    await vi.waitFor(() => expect(h.uploads).toHaveLength(1));
    const cancelHandle = h.uploads[0]?.handle.cancel;
    await h.runner.cancel();
    expect(cancelHandle).toHaveBeenCalled();
    expect(h.deps.deleteTransfer).toHaveBeenCalledWith('draft1');
    h.uploads[0]?.finish(); // let the pending run settle
    await run;
    expect(h.events.some((e) => e.type === 'error')).toBe(false);
  });

  it('suspend stops the uploads, keeps the draft and never finalizes', async () => {
    const h = setup({}, false);
    const run = h.runner.run({
      create,
      chunkSize: 1,
      files: [{ name: 'a.txt', size: 2, path: '', file: makeFile('a.txt', 2) }],
    });
    await vi.waitFor(() => expect(h.uploads).toHaveLength(1));
    h.runner.suspend();
    expect(h.uploads[0]?.handle.pause).toHaveBeenCalled();
    h.uploads[0]?.finish(); // the last request was already in flight
    await run;
    expect(h.deps.deleteTransfer).not.toHaveBeenCalled();
    expect(h.deps.finalizeTransfer).not.toHaveBeenCalled();
    expect(h.events.some((e) => e.type === 'error')).toBe(false);
  });
});

describe('TransferRunner with parallel uploads', () => {
  const items = (count: number) =>
    Array.from({ length: count }, (_, i) => {
      const name = `f${i}.txt`;
      return { name, size: 2, path: 'folder', file: makeFile(name, 2) };
    });
  const names = (h: Harness) => h.uploads.map((u) => u.options.file.name);
  const stateOf = (h: Harness) => h.events.reduce(sessionReducer, initialSessionState);
  const tick = () => new Promise((r) => setTimeout(r, 5));
  const failing = (h: Harness, at: number, error: Error): void => {
    const original = h.deps.createUpload;
    let calls = 0;
    h.deps.createUpload = (options) => {
      const handle = original(options);
      calls += 1;
      return calls === at ? { ...handle, promise: Promise.reject(error) } : handle;
    };
  };
  const noSpace = new ApiError({
    status: 507,
    code: 'INSUFFICIENT_DISK_SPACE',
    message: 'disk full',
  });

  it('sends a few files at a time and starts the next one when any finishes', async () => {
    const h = setup({}, false);
    const run = h.runner.run({ create, chunkSize: 1, files: items(UPLOAD_CONCURRENCY + 2) });
    await vi.waitFor(() => expect(h.uploads).toHaveLength(UPLOAD_CONCURRENCY));
    await tick();
    expect(h.uploads).toHaveLength(UPLOAD_CONCURRENCY);

    h.uploads[1]?.finish(); // not the first: completion order is free
    await vi.waitFor(() => expect(h.uploads).toHaveLength(UPLOAD_CONCURRENCY + 1));
    expect(stateOf(h).files.map((f) => f.status)).toEqual([
      'uploading',
      'uploaded',
      'uploading',
      'uploading',
      'queued',
    ]);
    h.uploads[0]?.finish();
    await vi.waitFor(() => expect(h.uploads).toHaveLength(UPLOAD_CONCURRENCY + 2));
    expect(h.deps.finalizeTransfer).not.toHaveBeenCalled();
    for (const upload of h.uploads) upload.finish();
    await run;
    expect(names(h)).toEqual(['f0.txt', 'f1.txt', 'f2.txt', 'f3.txt', 'f4.txt']);
    expect(stateOf(h).phase).toBe('done');
  });

  it('pauses, resumes and cancels every upload in flight', async () => {
    const h = setup({}, false);
    const run = h.runner.run({ create, chunkSize: 1, files: items(3) });
    await vi.waitFor(() => expect(h.uploads).toHaveLength(3));
    h.runner.pause();
    h.runner.resume();
    await h.runner.cancel();
    for (const { handle } of h.uploads) {
      expect(handle.pause).toHaveBeenCalledTimes(1);
      expect(handle.resume).toHaveBeenCalledTimes(1);
      expect(handle.cancel).toHaveBeenCalledTimes(1);
    }
    expect(h.deps.deleteTransfer).toHaveBeenCalledWith('draft1');
    for (const upload of h.uploads) upload.finish();
    await run;
  });

  it('stops the other uploads, without deleting them, before reporting a failure', async () => {
    const quota = new ApiError({ status: 413, code: 'QUOTA_EXCEEDED', message: 'no space' });
    const h = setup({}, false);
    failing(h, 2, quota);
    await h.runner.run({ create, chunkSize: 1, files: items(5) });
    expect(h.uploads).toHaveLength(3); // the queue stops
    expect(h.uploads[0]?.handle.pause).toHaveBeenCalled();
    expect(h.uploads[2]?.handle.pause).toHaveBeenCalled();
    expect(h.uploads[0]?.handle.cancel).not.toHaveBeenCalled();
    const state = stateOf(h);
    expect(state.phase).toBe('error');
    expect(state.files.map((f) => f.status)).toEqual([
      'queued',
      'error',
      'queued',
      'queued',
      'queued',
    ]);
    const seen = h.events.length;
    h.uploads[0]?.options.onProgress(1, 2);
    expect(h.events).toHaveLength(seen); // late events are ignored
  });

  it('keeps a file that completes while the others are being stopped', async () => {
    const quota = new ApiError({ status: 413, code: 'QUOTA_EXCEEDED', message: 'no space' });
    const h = setup({}, false);
    failing(h, 2, quota);
    const createUpload = h.deps.createUpload;
    h.deps.createUpload = (options) => {
      const handle = createUpload(options);
      if (options.file.name !== 'f0.txt') return handle;
      const upload = h.uploads[0];
      return {
        ...handle,
        pause: async () => {
          upload?.finish();
          await tick();
        },
      };
    };
    await h.runner.run({ create, chunkSize: 1, files: items(3) });
    expect(stateOf(h).files.map((f) => f.status)).toEqual(['uploaded', 'error', 'queued']);
  });

  it('goes on with fewer uploads when the files do not fit on the disk together', async () => {
    const h = setup({}, false);
    failing(h, 2, noSpace);
    const run = h.runner.run({ create, chunkSize: 1, files: items(2) });
    await vi.waitFor(() => expect(stateOf(h).files[1]?.status).toBe('queued'));
    await tick();
    expect(h.uploads).toHaveLength(2);
    h.uploads[0]?.finish();
    await vi.waitFor(() => expect(h.uploads).toHaveLength(3));
    expect(names(h)[2]).toBe('f1.txt');
    h.uploads[2]?.finish();
    await run;
    expect(stateOf(h).phase).toBe('done');
  });

  it('does not finalize when the server could not store a file, and a retry sends it again', async () => {
    const aborted = {
      id: 'u1',
      fileName: 'f1.txt',
      path: 'folder',
      totalSize: 2,
      status: 'aborted' as const,
      expiresAt: 4_100_000_000,
    };
    const h = setup({
      getTransfer: vi.fn(() =>
        Promise.resolve(makeTransferDetail({ status: 'uploading', uploads: [aborted] })),
      ),
    });
    const files = items(3);
    await h.runner.run({ create, chunkSize: 1, files });
    expect(h.deps.finalizeTransfer).not.toHaveBeenCalled();
    const state = stateOf(h);
    expect((state.error as ApiError).code).toBe('UPLOAD_FAILED');
    expect(state.files.map((f) => f.status)).toEqual(['uploaded', 'error', 'uploaded']);

    const again = setup();
    await again.runner.run({
      transferId: 'draft1',
      chunkSize: 1,
      files: files.map((file, index) => ({ ...file, uploaded: index !== 1 })),
    });
    expect(names(again)).toEqual(['f1.txt']);
    expect(stateOf(again).phase).toBe('done');
  });

  it('goes on when the server does not answer for a moment while it encrypts', async () => {
    const down = (status: number) =>
      new ApiError({ status, code: 'SERVICE_UNAVAILABLE', message: 'down' });
    const getTransfer = vi
      .fn()
      .mockRejectedValueOnce(down(0))
      .mockRejectedValueOnce(down(502))
      .mockRejectedValueOnce(down(429))
      .mockResolvedValue(makeTransferDetail({ status: 'uploading' }));
    const h = setup({ getTransfer });
    await h.runner.run({ create, chunkSize: 1, files: items(1) });
    expect(getTransfer).toHaveBeenCalledTimes(4);
    expect(stateOf(h).phase).toBe('done');
  });

  it('stops asking after a while, and at once when the draft is gone', async () => {
    for (const [status, calls] of [
      [503, 8],
      [404, 1],
    ] as const) {
      const getTransfer = vi.fn(() =>
        Promise.reject(new ApiError({ status, code: 'SERVICE_UNAVAILABLE', message: 'x' })),
      );
      const h = setup({ getTransfer });
      await h.runner.run({ create, chunkSize: 1, files: items(1) });
      expect(getTransfer).toHaveBeenCalledTimes(calls);
      expect(stateOf(h).phase).toBe('error');
    }
  });

  it('says which failed files the browser no longer has', async () => {
    const aborted = {
      id: 'u1',
      fileName: 'f0.txt',
      path: 'folder',
      totalSize: 2,
      status: 'aborted' as const,
      expiresAt: 4_100_000_000,
    };
    const h = setup({
      getTransfer: vi.fn(() =>
        Promise.resolve(makeTransferDetail({ status: 'uploading', uploads: [aborted] })),
      ),
    });
    const files = items(2).map((item, index) => (index === 0 ? { ...item, file: null } : item));
    await h.runner.run({ transferId: 'draft1', chunkSize: 1, files });
    expect(stateOf(h).files.map((f) => [f.status, f.needsPick])).toEqual([
      ['error', true],
      ['uploaded', undefined],
    ]);
  });

  it('finds a failed file whose name was cleaned by the server, not another of the same size', async () => {
    const aborted = {
      id: 'u1',
      fileName: 'a_b.txt',
      path: '',
      totalSize: 2,
      status: 'aborted' as const,
      expiresAt: 4_100_000_000,
    };
    const h = setup({
      getTransfer: vi.fn(() =>
        Promise.resolve(makeTransferDetail({ status: 'uploading', uploads: [aborted] })),
      ),
    });
    const files = ['other.txt', 'a:b.txt'].map((name) => ({
      name,
      size: 2,
      path: '',
      file: new File(['xx'], name),
    }));
    await h.runner.run({ create, chunkSize: 1, files });
    expect(stateOf(h).files.map((f) => f.status)).toEqual(['uploaded', 'error']);
  });

  it('reports a full disk when a file does not fit on its own either', async () => {
    const h = setup();
    h.deps.createUpload = vi.fn(() => ({
      promise: Promise.reject(noSpace),
      pause: () => Promise.resolve(),
      resume: vi.fn(),
      cancel: () => Promise.resolve(),
    }));
    await h.runner.run({ create, chunkSize: 1, files: items(1) });
    expect(h.deps.createUpload).toHaveBeenCalledTimes(2); // retried once the server is idle
    expect(stateOf(h).files[0]?.status).toBe('error');
    expect(stateOf(h).error).toBe(noSpace);
  });
});

describe('sessionReducer helpers', () => {
  it('sums sent and total bytes', () => {
    const events: RunnerEvent[] = [
      {
        type: 'files',
        files: [
          { name: 'a', size: 10, path: '' },
          { name: 'b', size: 30, path: '' },
        ],
      },
      { type: 'fileStatus', index: 0, status: 'uploaded' },
      { type: 'fileStatus', index: 1, status: 'uploading' },
      { type: 'progress', index: 1, sent: 15, speed: 5 },
    ];
    const state = events.reduce(sessionReducer, initialSessionState);
    expect(totalBytes(state)).toBe(40);
    expect(sentBytes(state)).toBe(25);
    expect(state.speed).toBe(5);
  });
});
