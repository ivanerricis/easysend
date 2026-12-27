import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { appFile, emulateApp } from '@/test/native-app';
import { makeTransferDetail } from './fixtures';
import { pickedFromApp } from './folders';
import { useUploadSession } from './useUploadSession';

const files = [
  { name: 'a.jpg', size: 100, path: '', uploaded: true },
  { name: 'b.jpg', size: 100, path: '' },
];
const running = [
  { type: 'files', files },
  { type: 'phase', phase: 'creating' },
  { type: 'transfer', transferId: 't1' },
  { type: 'phase', phase: 'uploading' },
  { type: 'progress', index: 1, sent: 40, speed: 10 },
];
const result = makeTransferDetail();
const items = () =>
  pickedFromApp([appFile('id-a', 'a.jpg'), appFile('id-b', 'b.jpg')]).map(({ file, path }) => ({
    name: file.name,
    size: file.size,
    path,
    file,
  }));

function setup(options: Parameters<typeof useUploadSession>[0] = {}) {
  const app = emulateApp();
  const onEvent = vi.fn();
  const view = renderHook(
    (props: Parameters<typeof useUploadSession>[0]) =>
      useUploadSession({ onEvent, user: 'u1', ...props }),
    { initialProps: options },
  );
  const replay = (events: unknown[], shared: unknown[] = []) =>
    app.emit({ type: 'state', v: 1, events, shared });
  const live = (event: unknown) => app.emit({ type: 'event', event });
  const state = () => view.result.current.state;
  const session = () => view.result.current;
  return { app, onEvent, view, replay, live, state, session };
}

describe('upload session inside the Android app', () => {
  it('says hello and works when the app never answers', () => {
    const { app, state, session } = setup();
    expect(app.upload()).toEqual([{ type: 'hello', v: 1, user: 'u1' }]);
    expect(state().phase).toBe('idle');
    act(() => session().start({ create: { mode: 'link' }, files: items(), chunkSize: 5 }));
    expect(app.sentOf('start')).toEqual([
      { type: 'start', create: { mode: 'link' }, files: ['id-a', 'id-b'], chunkSize: 5 },
    ]);
    // The app decides what happens.
    expect(state().phase).toBe('idle');
  });

  it('rebuilds the upload from the state, telling that it is a replay', () => {
    const { replay, live, state, onEvent } = setup();
    replay(running);
    // A second answer (a second hello) starts again from a clean state.
    replay(running);
    expect(state()).toMatchObject({ phase: 'uploading', transferId: 't1' });
    expect(state().files.map((f) => [f.status, f.sent])).toEqual([
      ['uploaded', 100],
      ['queued', 40],
    ]);
    expect(onEvent).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'progress' }), true);
    live({ type: 'done', result });
    expect(state().phase).toBe('done');
    expect(onEvent).toHaveBeenLastCalledWith({ type: 'done', result }, false);
  });

  it('marks the lost files to pick again and retries with their new ids', () => {
    const { app, replay, live, state, session } = setup();
    replay(running);
    live({
      type: 'error',
      error: { status: 0, code: 'UPLOAD_FAILED', message: 'x', details: { needsPick: [1] } },
    });
    expect(state().phase).toBe('error');
    expect(state().files[1]).toMatchObject({ status: 'error', needsPick: true });
    expect(state().files[0]?.needsPick).toBeUndefined();
    act(() => session().retry());
    act(() => session().retry(pickedFromApp([appFile('new', 'b.jpg')])));
    expect(app.sentOf('retry')).toEqual([{ type: 'retry' }, { type: 'retry', files: ['new'] }]);
  });

  it('pauses, resumes and cancels, dropping what still arrives', async () => {
    const { app, replay, live, state, session, onEvent } = setup();
    replay(running);
    act(() => session().pause());
    act(() => session().resume());
    await act(() => session().cancel());
    expect(app.upload().slice(1)).toEqual([
      { type: 'pause' },
      { type: 'resume' },
      { type: 'cancel' },
    ]);
    expect(state().phase).toBe('idle');
    onEvent.mockClear();
    live({ type: 'progress', index: 1, sent: 50, speed: 1 });
    expect(onEvent).not.toHaveBeenCalled();
    // The next upload is heard again.
    live({ type: 'files', files });
    live({ type: 'phase', phase: 'creating' });
    expect(state().phase).toBe('creating');
  });

  it.each([
    ['done', { type: 'done', result }],
    ['error', { type: 'error', error: { status: 500, code: 'INTERNAL_ERROR', message: 'x' } }],
  ])('dismisses the upload on reset after %s', (_name, event) => {
    const { app, replay, state, session } = setup();
    replay([...running, event]);
    act(() => session().reset());
    expect(app.sentOf('dismiss')).toHaveLength(1);
    expect(state().phase).toBe('idle');
  });

  it('says bye when the page goes away, without stopping the upload', () => {
    const { app, replay, view } = setup();
    replay(running);
    view.unmount();
    expect(app.upload()).toEqual([{ type: 'hello', v: 1, user: 'u1' }, { type: 'bye' }]);
  });

  it('hands over the shared files once the page is ready for them', () => {
    const onShared = vi.fn();
    const { app, replay, view } = setup({ onShared, ready: false });
    replay([], [appFile('a', 'a.jpg')]);
    app.emit({ type: 'shared', files: [appFile('b', 'b.jpg')] });
    expect(onShared).not.toHaveBeenCalled();
    view.rerender({ onShared, ready: true });
    expect(onShared).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ path: '' }),
      expect.objectContaining({ path: '' }),
    ]);
  });

  it('stays in the page for a session with its own dependencies', () => {
    const { app } = setup({ deps: {} });
    expect(app.upload()).toEqual([]);
  });
});
