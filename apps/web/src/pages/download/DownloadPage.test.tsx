import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiError, makePublicSettings, renderWithProviders } from '@/test/render';
import DownloadPage from './DownloadPage';

const TOKEN = 'tok_abcdefghijklmnopqrstuvwxyz0123456789';
const INFO_KEY = `GET /api/downloads/${TOKEN}`;

const future = Math.floor(Date.now() / 1000) + 3 * 86_400;

function unlockedInfo(overrides: Record<string, unknown> = {}) {
  return {
    locked: false,
    title: 'Holiday photos',
    message: 'Line one\nLine two',
    senderName: 'Ada Lovelace',
    files: [
      { id: 'f1', name: 'one.jpg', path: '', sizeBytes: 2048 },
      { id: 'f2', name: 'two.pdf', path: '', sizeBytes: 1_048_576 },
    ],
    totalBytes: 1_050_624,
    expiresAt: future,
    downloadCount: 1,
    maxDownloads: null,
    ...overrides,
  };
}

function renderPage(routes: Record<string, unknown>) {
  return renderWithProviders(
    <Routes>
      <Route path="/d/:token" element={<DownloadPage />} />
    </Routes>,
    {
      route: `/d/${TOKEN}`,
      publicSettings: makePublicSettings({
        appearance: { ...makePublicSettings().appearance, instanceName: 'Acme Share' },
      }),
      routes,
    },
  );
}

// jsdom cannot navigate: swallow the default action of link clicks.
const preventNavigation = (event: Event) => {
  if ((event.target as Element).closest('a')) event.preventDefault();
};
beforeEach(() => document.addEventListener('click', preventNavigation));
afterEach(() => document.removeEventListener('click', preventNavigation));

describe('DownloadPage', () => {
  it('unlocks a protected link with the password and then shows the files', async () => {
    let unlocked = false;
    const { api } = renderPage({
      [INFO_KEY]: () => (unlocked ? unlockedInfo() : { locked: true, expiresAt: future }),
      [`POST /api/downloads/${TOKEN}/unlock`]: () => {
        unlocked = true;
        return { status: 204 };
      },
    });
    await screen.findByRole('heading', { level: 1, name: /protected/i });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await screen.findByRole('heading', { level: 1, name: 'Holiday photos' });
    expect(api.callsTo(`POST /api/downloads/${TOKEN}/unlock`)[0]?.body).toEqual({
      password: 'secret',
    });
  });

  it('shows an inline error for a wrong password', async () => {
    renderPage({
      [INFO_KEY]: { locked: true, expiresAt: future },
      [`POST /api/downloads/${TOKEN}/unlock`]: apiError(403, 'PASSWORD_INCORRECT'),
    });
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByText('The password you entered is incorrect.')).toBeInTheDocument();
  });

  it('says that the unlock did not go through when the server fails', async () => {
    const { api } = renderPage({
      [INFO_KEY]: { locked: true, expiresAt: future },
      [`POST /api/downloads/${TOKEN}/unlock`]: apiError(502, 'INTERNAL_ERROR'),
    });
    const field = await screen.findByLabelText('Password');
    fireEvent.change(field, { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/error/i);
    expect(field).toHaveValue('secret');
    expect(api.callsTo(INFO_KEY)).toHaveLength(1);
  });

  it('shows the retry time when the unlock is rate limited', async () => {
    renderPage({
      [INFO_KEY]: { locked: true, expiresAt: future },
      [`POST /api/downloads/${TOKEN}/unlock`]: {
        status: 429,
        body: { error: { code: 'RATE_LIMITED', message: 'x', requestId: 'r' } },
        headers: { 'Retry-After': '120' },
      },
    });
    fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'nope' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByText(/Try again in 2 min/)).toBeInTheDocument();
  });

  it('falls back to the instance name when the sender has no display name', async () => {
    renderPage({ [INFO_KEY]: unlockedInfo({ senderName: null }) });
    expect(await screen.findByText('Sent by Acme Share')).toBeInTheDocument();
  });

  it('shows the sender name and keeps the message line breaks as plain text', async () => {
    renderPage({ [INFO_KEY]: unlockedInfo({ message: '<b>hi</b>\nthere' }) });
    expect(await screen.findByText('Sent by Ada Lovelace')).toBeInTheDocument();
    const message = screen.getByText(/<b>hi<\/b>/);
    expect(message.className).toContain('whitespace-pre-wrap');
    expect(message.querySelector('b')).toBeNull();
  });

  it('groups files by folder with count and size, expanded for small transfers', async () => {
    renderPage({
      [INFO_KEY]: unlockedInfo({
        files: [
          { id: 'f1', name: 'top.txt', path: '', sizeBytes: 1024 },
          { id: 'f2', name: 'a.jpg', path: 'photos', sizeBytes: 1024 },
          { id: 'f3', name: 'b.jpg', path: 'photos/2030', sizeBytes: 1024 },
        ],
      }),
    });
    await screen.findByRole('heading', { level: 1, name: 'Holiday photos' });
    const folders = screen.getAllByTestId('folder-row');
    expect(folders[0]).toHaveTextContent('photos');
    expect(folders[0]).toHaveTextContent('2 files');
    expect(folders[0]).toHaveAttribute('aria-expanded', 'true');
    // Only the first level folds: deeper folders are a path next to the name of the file.
    expect(folders).toHaveLength(1);
    expect(screen.getByText('2030')).toBeVisible();
    const nested = screen.getByRole('link', { name: /Download photos\/2030\/b\.jpg/ });
    expect(nested).toHaveAttribute('href', `/api/downloads/${TOKEN}/files/f3`);
    fireEvent.click(folders[0]!);
    expect(screen.queryByRole('link', { name: /Download photos\/2030\/b\.jpg/ })).toBeNull();
  });

  it('collapses folders by default when the transfer has more than 50 files', async () => {
    const files = Array.from({ length: 51 }, (_, i) => ({
      id: `f${i}`,
      name: `n${i}.txt`,
      path: 'big',
      sizeBytes: 1,
    }));
    renderPage({ [INFO_KEY]: unlockedInfo({ files }) });
    await screen.findByRole('heading', { level: 1, name: 'Holiday photos' });
    expect(screen.getByTestId('folder-row')).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: /Download big\/n0\.txt/ })).toBeNull();
  });

  it('links each file and the zip, including the selection', async () => {
    renderPage({ [INFO_KEY]: unlockedInfo() });
    await screen.findByRole('heading', { level: 1, name: 'Holiday photos' });
    const one = screen.getByRole('link', { name: /Download one\.jpg/ });
    expect(one).toHaveAttribute('href', `/api/downloads/${TOKEN}/files/f1`);
    expect(one).toHaveAttribute('download');
    expect(screen.getByRole('link', { name: /^Download all/ })).toHaveAttribute(
      'href',
      `/api/downloads/${TOKEN}/zip`,
    );
    expect(screen.queryByRole('link', { name: /^Download \d+ files?/ })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select two.pdf' }));
    expect(screen.getByRole('link', { name: /^Download 1 file / })).toHaveAttribute(
      'href',
      `/api/downloads/${TOKEN}/zip?selection=Ag`,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all files' }));
    expect(screen.getByRole('link', { name: /^Download 2 files / })).toHaveAttribute(
      'href',
      `/api/downloads/${TOKEN}/zip`,
    );
  });

  it('announces the start of a download and refetches the counter', async () => {
    const { api } = renderPage({ [INFO_KEY]: unlockedInfo() });
    await screen.findByRole('heading', { level: 1, name: 'Holiday photos' });
    fireEvent.click(screen.getByRole('link', { name: /Download one\.jpg/ }));
    expect(await screen.findByText(/Download started/)).toBeInTheDocument();
    await waitFor(() => expect(api.callsTo(INFO_KEY).length).toBeGreaterThan(1), {
      timeout: 4000,
    });
  });

  it('warns when the download limit is close', async () => {
    renderPage({ [INFO_KEY]: unlockedInfo({ maxDownloads: 3, downloadCount: 2 }) });
    expect(await screen.findByText(/Only 1 download left/)).toBeInTheDocument();
    expect(screen.getByText('2 of 3 used')).toBeInTheDocument();
  });

  it.each([
    ['TRANSFER_NOT_FOUND', 404, 'Link not valid'],
    ['TRANSFER_EXPIRED', 410, 'Transfer expired'],
    ['TRANSFER_REVOKED', 410, 'Transfer revoked'],
    ['DOWNLOAD_LIMIT_REACHED', 410, 'Download limit reached'],
    ['RATE_LIMITED', 429, 'Too many requests'],
    ['INTERNAL_ERROR', 500, 'Could not load the transfer'],
  ])('renders the %s state with its own h1', async (code, status, title) => {
    renderPage({ [INFO_KEY]: apiError(status, code) });
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
  });
});
