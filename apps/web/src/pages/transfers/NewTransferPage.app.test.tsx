/** The send page inside the Android app: the app owns the files and the upload. */
import { staticConfig } from '@easysend/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DRAFT_STORAGE_KEY, saveDraft } from '@/features/upload/draft';
import { makeTransferDetail } from '@/features/upload/fixtures';
import { appFile, emulateApp } from '@/test/native-app';
import { emulatePhone } from '@/test/phone';
import { makeUser, renderApp } from '@/test/render';

const config = { chunkSizeBytes: 5_000_000, ...staticConfig };
const result = makeTransferDetail();
const running = [
  { type: 'files', files: [{ name: 'photo.jpg', size: 100, path: '' }] },
  { type: 'phase', phase: 'creating' },
  { type: 'transfer', transferId: 't1' },
  { type: 'phase', phase: 'uploading' },
];

async function renderPage(route = '/') {
  const app = emulateApp();
  const view = renderApp({
    route,
    session: makeUser(),
    routes: { 'GET /api/config': config },
  });
  await screen.findByRole('button', { name: /Choose files|More files/ });
  const replay = (events: unknown[], shared: unknown[] = []) =>
    app.emit({ type: 'state', v: 1, events, shared });
  const live = (event: unknown) => app.emit({ type: 'event', event });
  return { ...view, app, replay, live };
}

function answerPick(
  app: ReturnType<typeof emulateApp>,
  files: unknown[],
  unreadable: string[] = [],
) {
  const request = app.sentOf('pick').at(-1)?.request;
  app.emit({ type: 'picked', request, files, unreadable });
}

describe('NewTransferPage in the app', () => {
  it('picks with the app, warns about what it cannot read and starts with the ids', async () => {
    const { app, api } = await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Choose files' }));
    expect(app.sentOf('pick')[0]?.kind).toBe('files');
    // Shared files arrive while the picker is open: none of the two is lost.
    app.emit({ type: 'shared', files: [appFile('s', 'shared.jpg')] });
    answerPick(app, [appFile('a', 'photo.jpg')], ['locked.pdf']);
    const list = await screen.findByRole('list', { name: 'Selected files' });
    expect(within(list).getByText('photo.jpg')).toBeInTheDocument();
    expect(within(list).getByText('shared.jpg')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('locked.pdf');

    fireEvent.click(screen.getByRole('button', { name: 'Choose folder' }));
    expect(app.sentOf('pick')[1]?.kind).toBe('folder');

    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    await waitFor(() => expect(app.sentOf('start')).toHaveLength(1));
    expect(app.sentOf('start')[0]).toMatchObject({
      files: ['s', 'a'],
      chunkSize: 5_000_000,
      create: { mode: 'link' },
    });
    expect(api.callsTo('POST /api/transfers')).toHaveLength(0);
  });

  it('links to the upload request that is being answered', async () => {
    const { app } = await renderPage();
    app.emit({ type: 'state', v: 1, events: [], shared: [], busy: { request: 'tok' } });
    expect(screen.getByRole('link', { name: 'Show the current upload' })).toHaveAttribute(
      'href',
      '/r/tok',
    );
    expect(screen.getByRole('button', { name: 'Create link' })).toBeDisabled();
  });

  it('shows the upload of the app without draft, warnings or questions', async () => {
    saveDraft({
      userId: 'user-1',
      transferId: 'old',
      values: {
        mode: 'link',
        title: '',
        message: '',
        recipients: [],
        expiresIn: '1w',
        maxDownloads: '',
      },
      files: [],
      createdAt: 1,
    });
    const saved = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    const { app, replay, router, unmount } = await renderPage();
    expect(screen.queryByText('An upload was interrupted')).not.toBeInTheDocument();
    replay(running);
    expect(screen.getByRole('heading', { name: 'Uploading files…' })).toBeInTheDocument();
    expect(screen.getByText(/goes on in the background/)).toBeInTheDocument();
    expect(window.localStorage.getItem(DRAFT_STORAGE_KEY)).toBe(saved);
    const leave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leave);
    expect(leave.defaultPrevented).toBe(false);
    await act(() => router.navigate('/transfers'));
    expect(router.state.location.pathname).toBe('/transfers');
    await waitFor(() => expect(app.sentOf('bye')).toHaveLength(1));
    expect(app.sentOf('cancel')).toHaveLength(0);
    unmount();
  });

  it('shows the result of a finished upload again without the toast', async () => {
    const { app, replay } = await renderPage();
    replay([...running, { type: 'done', result }]);
    expect(screen.getByRole('heading', { name: 'Your transfer is ready' })).toBeInTheDocument();
    expect(screen.queryByText('Upload completed')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New transfer' }));
    expect(app.sentOf('dismiss')).toHaveLength(1);
  });

  it('tells when the upload completes now', async () => {
    const { replay, live } = await renderPage();
    replay(running);
    live({ type: 'done', result });
    expect(await screen.findByText('Upload completed')).toBeInTheDocument();
  });

  it('asks for the lost files with the picker of the app', async () => {
    const { app, replay, live } = await renderPage();
    replay(running);
    live({ type: 'fileStatus', index: 0, status: 'error' });
    live({
      type: 'error',
      error: { status: 0, code: 'UPLOAD_FAILED', message: 'x', details: { needsPick: [0] } },
    });
    expect(screen.getByText(/The app can no longer read these files/)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/moved or changed/);
    expect(screen.queryByText(/goes on in the background/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Select files and resume' }));
    answerPick(app, [appFile('again', 'photo.jpg')]);
    await waitFor(() => expect(app.sentOf('retry')).toEqual([{ type: 'retry', files: ['again'] }]));
  });

  it('goes to the login when the app says the session is over', async () => {
    const { replay, live, router, api } = await renderPage();
    replay(running);
    // From now on the server knows nobody.
    api.fetchMock.mockImplementation(() =>
      Promise.resolve(
        Response.json(
          { error: { code: 'UNAUTHENTICATED', message: 'x', requestId: 'r' } },
          { status: 401 },
        ),
      ),
    );
    live({ type: 'error', error: { status: 401, code: 'UNAUTHENTICATED', message: 'x' } });
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
  });

  it('shares the link through the app', async () => {
    emulatePhone();
    const { app, replay } = await renderPage();
    replay([...running, { type: 'done', result }]);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(app.sentOf('share')).toEqual([{ type: 'share', url: result.shareUrl }]);
  });
});
