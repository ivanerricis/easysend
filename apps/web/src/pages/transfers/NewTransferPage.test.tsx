import { staticConfig } from '@easysend/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSession } from '@/app/providers/SessionProvider';
import { queryKeys } from '@/app/query';
import { DRAFT_STORAGE_KEY, loadDraft, saveDraft } from '@/features/upload/draft';
import { makeTransferDetail } from '@/features/upload/fixtures';
import type { FileUploadOptions } from '@/features/upload/tus-file';
import { apiError, makeUser, renderApp, renderWithProviders } from '@/test/render';
import NewTransferPage from './NewTransferPage';

const uploads = vi.hoisted(() => ({
  calls: [] as FileUploadOptions[],
  /** Uploads never end. */
  hold: false,
  pause: vi.fn(() => Promise.resolve()),
}));
vi.mock('@/features/upload/tus-file', () => ({
  createFileUpload: (options: FileUploadOptions) => {
    uploads.calls.push(options);
    if (!uploads.hold) options.onProgress(options.file.size, options.file.size);
    return {
      promise: uploads.hold ? new Promise<void>(() => undefined) : Promise.resolve(),
      pause: uploads.pause,
      resume: vi.fn(),
      cancel: vi.fn(() => Promise.resolve()),
    };
  },
}));

const shared = vi.hoisted(() => ({
  files: [] as File[],
  clear: vi.fn(() => Promise.resolve()),
  discard: vi.fn(),
}));
vi.mock('@/features/upload/shared-files', () => ({
  SHARED_PARAM: 'shared',
  takeSharedFiles: (id: string) =>
    Promise.resolve(id === 'share1' ? { files: shared.files, discard: shared.discard } : null),
  clearSharedFiles: shared.clear,
  registerShareWorker: () => undefined,
}));

const config = { chunkSizeBytes: 5_000_000, ...staticConfig };
const draftTransfer = makeTransferDetail({
  id: 'draft1',
  status: 'uploading',
  shareUrl: null,
  files: [],
});

function baseRoutes(extra: Record<string, unknown> = {}) {
  return {
    'GET /api/config': config,
    'GET /api/me': { user: makeUser(), usedBytes: 0, quotaBytes: null },
    ...extra,
  };
}

function pickFiles(files: File[]) {
  fireEvent.change(screen.getByTestId('file-input'), { target: { files } });
}

/** The page as `RequireAuth` shows it: only once the user is known. */
function LoggedInPage() {
  return useSession().user ? <NewTransferPage /> : null;
}

async function renderPage(extra: Record<string, unknown> = {}) {
  const view = renderWithProviders(<LoggedInPage />, {
    session: makeUser(),
    routes: baseRoutes(extra),
  });
  await screen.findByRole('button', { name: 'Choose files' });
  return view;
}

const photo = new File(['hello world'], 'photo.jpg', { type: 'image/jpeg', lastModified: 1 });

beforeEach(() => {
  uploads.calls.length = 0;
  uploads.hold = false;
  uploads.pause.mockClear();
  shared.files.length = 0;
  shared.clear.mockClear();
  shared.discard.mockClear();
});

describe('files shared from other apps', () => {
  it('lists them, sends them and then deletes the copies', async () => {
    shared.files.push(photo, new File(['x'], 'clip.mp4'));
    const { router } = renderApp({
      route: '/?shared=share1',
      session: makeUser(),
      routes: baseRoutes(),
    });
    const list = await screen.findByRole('list', { name: 'Selected files' });
    expect(within(list).getByText('photo.jpg')).toBeInTheDocument();
    expect(within(list).getByText('clip.mp4')).toBeInTheDocument();
    await waitFor(() => expect(router.state.location.search).toBe(''));
    expect(shared.discard).not.toHaveBeenCalled();
    expect(shared.clear).toHaveBeenCalledOnce();
  });

  it('keeps the parameter for after the login', async () => {
    const { router } = renderApp({ route: '/?shared=share1' });
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(new URLSearchParams(router.state.location.search).get('returnTo')).toBe(
      '/?shared=share1',
    );
  });

  it('says so when they did not arrive, until files are chosen', async () => {
    renderApp({ route: '/?shared=failed', session: makeUser(), routes: baseRoutes() });
    expect(await screen.findByText(/The shared files did not arrive/)).toBeInTheDocument();
    pickFiles([photo]);
    await waitFor(() =>
      expect(screen.queryByText(/The shared files did not arrive/)).not.toBeInTheDocument(),
    );
  });

  it('drops an unused share when the page is opened normally', async () => {
    await renderPage();
    await waitFor(() => expect(shared.clear).toHaveBeenCalledOnce());
  });
});

describe('NewTransferPage form', () => {
  it('lists the chosen files with their size and lets you remove them', async () => {
    await renderPage();
    pickFiles([photo]);
    const list = await screen.findByRole('list', { name: 'Selected files' });
    expect(within(list).getByText('photo.jpg')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo.jpg' }));
    expect(screen.queryByRole('list', { name: 'Selected files' })).not.toBeInTheDocument();
  });

  it('groups a picked folder, tells same-named files apart by folder and removes the folder', async () => {
    await renderPage();
    const inFolder = (path: string, name: string) => {
      const file = new File(['hello'], name);
      Object.defineProperty(file, 'webkitRelativePath', { value: `${path}/${name}` });
      return file;
    };
    const pickFolder = (files: File[]) =>
      fireEvent.change(screen.getByTestId('folder-input'), { target: { files } });
    pickFolder([inFolder('a', 'x.txt'), inFolder('b', 'x.txt')]);
    expect(await screen.findByText('2 files added.')).toBeInTheDocument();
    // Same name and size at the root is a different file from the ones in the folders.
    pickFiles([new File(['hello'], 'x.txt')]);
    expect(await screen.findByText('1 file added.')).toBeInTheDocument();
    // Picking the same folder again adds nothing.
    pickFolder([inFolder('a', 'x.txt')]);
    expect(await screen.findByText('0 files added. 1 duplicate skipped.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove folder a' }));
    expect(screen.getByText('Folder a removed.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove folder a' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove folder b' })).toBeInTheDocument();
  });

  it('shows recipients only in email mode and requires at least one', async () => {
    const { api } = await renderPage();
    expect(screen.queryByLabelText('Recipients')).not.toBeInTheDocument();
    pickFiles([photo]);
    fireEvent.click(screen.getByRole('radio', { name: 'Send by email' }));
    expect(screen.getByLabelText('Recipients')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect((await screen.findAllByText('Add at least one recipient.')).length).toBeGreaterThan(0);
    expect(api.callsTo('POST /api/transfers')).toHaveLength(0);
  });

  it('adds several recipients at once and rejects invalid or duplicate ones', async () => {
    await renderPage();
    fireEvent.click(screen.getByRole('radio', { name: 'Send by email' }));
    const input = screen.getByLabelText('Recipients');
    fireEvent.change(input, { target: { value: 'a@example.com, B@example.com; A@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    const list = await screen.findByRole('list', { name: 'Added recipients' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    fireEvent.paste(input, {
      clipboardData: { getData: () => 'c@example.com\nd@example.com' },
    });
    await waitFor(() => expect(within(list).getAllByRole('listitem')).toHaveLength(4));
    fireEvent.change(input, { target: { value: 'not-an-email' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(
      (await screen.findAllByText('"not-an-email" is not a valid email address.')).length,
    ).toBeGreaterThan(0);
  });

  it('checks the minimum password length', async () => {
    const { api } = await renderPage();
    pickFiles([photo]);
    fireEvent.click(screen.getByRole('button', { name: /^Password/ }));
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect((await screen.findAllByText(/at least 8 characters/)).length).toBeGreaterThan(0);
    expect(api.callsTo('POST /api/transfers')).toHaveLength(0);
  });

  it('asks for a file before creating anything', async () => {
    const { api } = await renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect(await screen.findByText('Add at least one file.')).toBeVisible();
    expect(api.callsTo('POST /api/transfers')).toHaveLength(0);
  });

  it('warns and blocks when the files exceed the remaining space', async () => {
    await renderPage({
      'GET /api/me': { user: makeUser(), usedBytes: 90, quotaBytes: 100 },
    });
    pickFiles([new File([new Uint8Array(50)], 'big.bin', { lastModified: 2 })]);
    expect(await screen.findByText(/larger than the space you have left/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create link' })).toBeDisabled();
  });
});

describe('NewTransferPage upload flow', () => {
  it('creates the draft, uploads, waits for encryption, finalizes and shows the link', async () => {
    let polls = 0;
    const { api } = await renderPage({
      'POST /api/transfers': { status: 201, body: draftTransfer },
      'GET /api/transfers/draft1': () => {
        polls += 1;
        return draftTransfer;
      },
      'POST /api/transfers/draft1/finalize': makeTransferDetail({
        id: 'draft1',
        shareUrl: 'http://localhost:8080/d/secret-token',
        fileCount: 1,
        totalBytes: 11,
      }),
    });
    pickFiles([photo]);
    fireEvent.click(screen.getByRole('button', { name: /^Title and message/ }));
    fireEvent.change(screen.getByLabelText(/^Title/), { target: { value: 'Holiday' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));

    expect(await screen.findByRole('heading', { name: 'Your transfer is ready' })).toBeVisible();
    expect(screen.getByLabelText('Download link')).toHaveValue(
      'http://localhost:8080/d/secret-token',
    );
    expect(screen.getByRole('link', { name: 'View transfer' })).toHaveAttribute(
      'href',
      '/transfers/draft1',
    );
    expect(screen.getByRole('button', { name: 'New transfer' })).toBeInTheDocument();

    const [create] = api.callsTo('POST /api/transfers');
    expect(create?.body).toEqual({ mode: 'link', expiresIn: '1w', title: 'Holiday' });
    expect(uploads.calls).toHaveLength(1);
    expect(uploads.calls[0]).toMatchObject({
      transferId: 'draft1',
      chunkSize: 5_000_000,
      path: '',
    });
    expect(polls).toBeGreaterThanOrEqual(1);
    expect(api.callsTo('POST /api/transfers/draft1/finalize')).toHaveLength(1);
    expect(window.localStorage.getItem(DRAFT_STORAGE_KEY)).toBeNull();
  });

  describe('leaving the page', () => {
    const processing = makeTransferDetail({
      id: 'draft1',
      status: 'uploading',
      uploads: [
        {
          id: 'u1',
          fileName: 'photo.jpg',
          path: '',
          totalSize: 11,
          status: 'processing',
          expiresAt: 4_100_000_000,
        },
      ],
    });
    async function startUpload(extra: Record<string, unknown> = {}) {
      const view = renderApp({
        route: '/transfers',
        session: makeUser(),
        routes: baseRoutes({
          'POST /api/transfers': { status: 201, body: draftTransfer },
          'GET /api/transfers/draft1': draftTransfer,
          'GET /api/transfers': { items: [], total: 0, page: 1, pageSize: 20 },
          'POST /api/transfers/draft1/finalize': makeTransferDetail({ id: 'draft1' }),
          ...extra,
        }),
      });
      await waitFor(() => expect(view.router.state.navigation.state).toBe('idle'));
      await act(() => view.router.navigate('/'));
      await screen.findByRole('button', { name: 'Choose files' });
      pickFiles([photo]);
      fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
      return view;
    }
    const answer = async (name: string) =>
      fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name }));

    it.each([
      ['a link', '/transfers'],
      ['the back button', -1],
    ] as const)(
      'asks first with %s; leaving stops the upload and keeps the draft',
      async (_name, target) => {
        uploads.hold = true;
        const { api, router } = await startUpload();
        await waitFor(() => expect(uploads.calls).toHaveLength(1));
        const go = () => act(() => void router.navigate(target as string));

        go();
        await answer('Keep uploading');
        await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
        expect(router.state.location.pathname).toBe('/');
        expect(uploads.pause).not.toHaveBeenCalled();

        go();
        await answer('Leave');
        await waitFor(() => expect(router.state.location.pathname).toBe('/transfers'));
        await waitFor(() => expect(uploads.pause).toHaveBeenCalled()); // the page is gone
        expect(screen.queryByRole('alertdialog')).toBeNull();
        expect(router.state.location.pathname).toBe('/transfers');
        expect(loadDraft(makeUser().id)?.transferId).toBe('draft1');
        expect(api.callsTo('DELETE /api/transfers/draft1')).toHaveLength(0);
      },
      15_000,
    );

    it('does not ask once every file is sent, and completes the transfer', async () => {
      let busy = true;
      const { api, router } = await startUpload({
        'GET /api/transfers/draft1': () => (busy ? processing : draftTransfer),
      });
      await screen.findByRole('heading', { name: 'Encrypting files…' });
      act(() => void router.navigate('/transfers'));
      await waitFor(() => expect(router.state.location.pathname).toBe('/transfers'));
      busy = false;
      await waitFor(
        () => expect(api.callsTo('POST /api/transfers/draft1/finalize')).toHaveLength(1),
        { timeout: 4000 },
      );
      await waitFor(() => expect(loadDraft(makeUser().id)).toBeNull());
    }, 15_000);
  });

  it('keeps the running upload on screen when reading the limits again fails', async () => {
    uploads.hold = true;
    let down = false;
    const { queryClient } = await renderPage({
      'GET /api/config': () => (down ? apiError(500, 'INTERNAL_ERROR') : config),
      'POST /api/transfers': { status: 201, body: draftTransfer },
    });
    pickFiles([photo]);
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    await screen.findByRole('button', { name: 'Pause' });

    // What the browser does by itself when the connection comes back.
    down = true;
    await act(() => queryClient.refetchQueries({ queryKey: queryKeys.config }));
    expect(queryClient.getQueryState(queryKeys.config)?.status).toBe('error');
    await act(() => new Promise((resolve) => setTimeout(resolve, 50))); // the page hears it later
    expect(screen.getByRole('button', { name: 'Pause' })).toBeVisible();
  });

  it('stores the draft (without the password) while the upload runs', async () => {
    let storedDuringUpload: string | null = null;
    await renderPage({
      'POST /api/transfers': { status: 201, body: draftTransfer },
      'GET /api/transfers/draft1': () => {
        storedDuringUpload = window.localStorage.getItem(DRAFT_STORAGE_KEY);
        return draftTransfer;
      },
      'POST /api/transfers/draft1/finalize': makeTransferDetail({ id: 'draft1' }),
    });
    pickFiles([photo]);
    fireEvent.click(screen.getByRole('button', { name: /^Password/ }));
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'correct horse' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    await screen.findByRole('heading', { name: 'Your transfer is ready' });
    expect(storedDuringUpload).toContain('draft1');
    expect(storedDuringUpload).toContain('photo.jpg');
    expect(storedDuringUpload).not.toContain('correct horse');
  });

  it('shows the encrypting state while the server processes the files', async () => {
    let busy = true;
    await renderPage({
      'POST /api/transfers': { status: 201, body: draftTransfer },
      'GET /api/transfers/draft1': () =>
        busy
          ? makeTransferDetail({
              id: 'draft1',
              status: 'uploading',
              uploads: [
                {
                  id: 'u1',
                  fileName: 'photo.jpg',
                  path: '',
                  totalSize: 11,
                  status: 'processing',
                  expiresAt: 4_100_000_000,
                },
              ],
            })
          : draftTransfer,
      'POST /api/transfers/draft1/finalize': makeTransferDetail({ id: 'draft1' }),
    });
    pickFiles([photo]);
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect(await screen.findByRole('heading', { name: 'Encrypting files…' })).toBeVisible();
    const bar = screen.getByRole('progressbar', { name: 'Total progress' });
    expect(bar).toHaveAttribute('aria-valuetext', expect.stringContaining('100%'));
    busy = false;
    await screen.findByRole('heading', { name: 'Your transfer is ready' }, { timeout: 4000 });
  }, 10_000);

  it('shows a clear message and a way back when creating the transfer is rate limited', async () => {
    await renderPage({ 'POST /api/transfers': apiError(429, 'RATE_LIMITED') });
    pickFiles([photo]);
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Too many requests/);
    fireEvent.click(screen.getByRole('button', { name: 'Back to the form' }));
    expect(await screen.findByRole('button', { name: 'Create link' })).toBeInTheDocument();
    expect(screen.getByText('photo.jpg')).toBeInTheDocument();
  });
});

describe('NewTransferPage interrupted upload', () => {
  const draft = {
    userId: makeUser().id,
    transferId: 'draft1',
    values: {
      mode: 'link' as const,
      title: 'Holiday',
      message: '',
      recipients: [],
      expiresIn: '1w' as const,
      maxDownloads: '',
    },
    files: [
      { name: 'done.txt', size: 4, lastModified: 1, path: '' },
      { name: 'photo.jpg', size: 11, lastModified: 1, path: '' },
    ],
    createdAt: 1,
  };
  const serverDraft = makeTransferDetail({
    id: 'draft1',
    status: 'uploading',
    shareUrl: null,
    files: [
      {
        id: 'f1',
        name: 'done.txt',
        path: '',
        sizeBytes: 4,
        mimeType: null,
        sha256: 'b'.repeat(64),
        createdAt: 1,
      },
    ],
  });

  it('offers to resume, asks for the missing files and continues the same draft', async () => {
    saveDraft(draft);
    const { api } = await renderPage({
      'GET /api/transfers/draft1': serverDraft,
      'POST /api/transfers/draft1/finalize': makeTransferDetail({ id: 'draft1' }),
    });
    expect(await screen.findByText('An upload was interrupted')).toBeVisible();
    expect(screen.getByText('— already uploaded')).toBeVisible();

    fireEvent.change(screen.getByTestId('resume-input'), {
      target: { files: [new File(['other'], 'wrong.txt')] },
    });
    expect(
      await screen.findByText(/Files not found among the ones you selected: photo\.jpg/),
    ).toBeVisible();
    expect(uploads.calls).toHaveLength(0);

    fireEvent.change(screen.getByTestId('resume-input'), {
      target: { files: [new File(['hello world'], 'photo.jpg', { lastModified: 99 })] },
    });
    expect(await screen.findByRole('heading', { name: 'Your transfer is ready' })).toBeVisible();
    expect(api.callsTo('POST /api/transfers')).toHaveLength(0);
    expect(uploads.calls.map((c) => [c.transferId, c.file.name])).toEqual([
      ['draft1', 'photo.jpg'],
    ]);
    expect(loadDraft(makeUser().id)).toBeNull();
  });

  it('does not ask again for a file the server is still encrypting', async () => {
    saveDraft(draft);
    await renderPage({
      'GET /api/transfers/draft1': {
        ...serverDraft,
        uploads: [
          {
            id: 'u1',
            fileName: 'photo.jpg',
            path: '',
            totalSize: 11,
            status: 'processing',
            expiresAt: 4_100_000_000,
          },
        ],
      },
    });
    expect(await screen.findAllByText('— already uploaded')).toHaveLength(2);
  });

  it('discards the draft after confirmation', async () => {
    saveDraft(draft);
    const { api } = await renderPage({
      'GET /api/transfers/draft1': serverDraft,
      'DELETE /api/transfers/draft1': { status: 204 },
    });
    await screen.findByText('An upload was interrupted');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(api.callsTo('DELETE /api/transfers/draft1')).toHaveLength(1));
    await waitFor(() =>
      expect(screen.queryByText('An upload was interrupted')).not.toBeInTheDocument(),
    );
    expect(loadDraft(makeUser().id)).toBeNull();
  });

  it('forgets a draft that no longer exists on the server', async () => {
    saveDraft(draft);
    await renderPage({ 'GET /api/transfers/draft1': apiError(404, 'TRANSFER_NOT_FOUND') });
    await waitFor(() => expect(loadDraft(makeUser().id)).toBeNull());
    expect(screen.queryByText('An upload was interrupted')).not.toBeInTheDocument();
  });
});
