import { describe, expect, it, vi } from 'vitest';
import { makeTransferDetail } from '@/features/upload/fixtures';
import { pickedFromApp } from '@/features/upload/folders';
import { appFile, emulateApp } from '@/test/native-app';
import { NativeFile, nativeApp, parseAppMessage, sendTheme, toApiError } from './native-app';

const state = (events: unknown[], shared: unknown[] = []) =>
  JSON.stringify({ type: 'state', v: 1, events, shared });

describe('messages of the app', () => {
  it.each([
    ['not a string', 42],
    ['not JSON', '{'],
    ['not an object', '"state"'],
    ['unknown', JSON.stringify({ type: 'reboot' })],
    ['another version', JSON.stringify({ type: 'state', v: 2, events: [], shared: [] })],
    ['malformed', JSON.stringify({ type: 'event', event: { type: 'progress', index: -1 } })],
  ])('ignores what is %s', (_name, data) => {
    expect(parseAppMessage(data)).toBeNull();
  });

  it('keeps the valid events and files of a state', () => {
    const result = makeTransferDetail();
    const message = parseAppMessage(
      state([{ type: 'nonsense' }, { type: 'done', result }], [appFile('a', 'a.jpg'), { id: 'b' }]),
    );
    expect(message).toEqual({
      type: 'state',
      v: 1,
      events: [{ type: 'done', result }],
      shared: [appFile('a', 'a.jpg')],
    });
  });

  it('accepts null or missing optional values and an unknown error code', () => {
    const message = parseAppMessage(
      JSON.stringify({
        type: 'event',
        event: {
          type: 'error',
          index: null,
          error: { status: 0, code: 'SOMETHING_NEW', message: 'x', requestId: null },
        },
      }),
    );
    if (message?.type !== 'event' || message.event.type !== 'error') throw new Error('not parsed');
    expect(message.event.index).toBeUndefined();
    const error = toApiError(message.event.error);
    expect(error).toMatchObject({ code: 'INTERNAL_ERROR', status: 0, requestId: undefined });
  });
});

describe('NativeFile', () => {
  it('is a File with the declared size, its own id and no content', () => {
    const file = new NativeFile(appFile('a', 'big.mov', 5_000_000_000));
    expect(file).toBeInstanceOf(File);
    expect(file).toMatchObject({
      name: 'big.mov',
      size: 5_000_000_000,
      type: 'image/jpeg',
      lastModified: 1,
      nativeId: 'a',
    });
  });

  it('keeps the folder and leaves out system files', () => {
    const picked = pickedFromApp([appFile('a', 'a.jpg', 1, 'trip'), appFile('b', '.DS_Store')]);
    expect(picked.map(({ file, path }) => [file.name, path])).toEqual([['a.jpg', 'trip']]);
    expect(picked[0]?.file).toBeInstanceOf(NativeFile);
  });
});

describe('the bridge', () => {
  it('is not there in a browser', () => {
    expect(nativeApp()).toBeNull();
    expect(() => sendTheme(false)).not.toThrow();
  });

  it('resolves a pick with its own answer only', async () => {
    const app = emulateApp();
    const answer = nativeApp()!.pick('folder');
    const [{ request, kind } = { request: '', kind: '' }] = app.sentOf('pick');
    expect(kind).toBe('folder');
    app.emit({ type: 'picked', request: 'other', files: [], unreadable: ['no'] });
    app.emit({ type: 'picked', request, files: [appFile('a', 'a.jpg')], unreadable: ['b'] });
    await expect(answer).resolves.toEqual({
      files: [appFile('a', 'a.jpg')],
      unreadable: ['b'],
    });
  });

  it('sends the computed page background as #rrggbb', () => {
    const app = emulateApp();
    const context = {
      fillStyle: '',
      fillRect: vi.fn(),
      getImageData: () => ({ data: [9, 9, 11, 255] }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    document.body.style.backgroundColor = 'rgb(9, 9, 11)';
    sendTheme(true);
    document.body.style.backgroundColor = '';
    expect(context.fillStyle).toBe('rgb(9, 9, 11)');
    expect(app.sent).toEqual([{ type: 'theme', background: '#09090b', dark: true }]);
  });
});
