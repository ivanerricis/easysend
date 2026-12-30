/** What the rest of the pages do inside the Android app, and not in a browser. */
import { staticConfig } from '@easysend/shared';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useSession } from '@/app/providers/SessionProvider';
import { RecoveryCodes } from '@/components/common/RecoveryCodes';
import * as nativeAppModule from '@/lib/native-app';
import { APP_CHANGED_IN } from '@/lib/native-app';
import { emulateApp } from '@/test/native-app';
import { emulatePhone } from '@/test/phone';
import { makeUser, renderApp, renderWithProviders } from '@/test/render';
import { useTheme } from '@/theme/theme-context';

const signedOut = { 'POST /api/auth/logout': { status: 204 } };

async function openMore() {
  emulatePhone();
  const view = renderApp({ route: '/more', session: makeUser(), routes: signedOut });
  await screen.findByRole('button', { name: 'Sign out' });
  return view;
}

describe('change server', () => {
  it('is offered under "More" in the app', async () => {
    const app = emulateApp();
    await openMore();
    fireEvent.click(screen.getByRole('button', { name: 'Change server' }));
    expect(app.sentOf('changeServer')).toHaveLength(1);
  });

  it('is offered on the login page in the app', async () => {
    const app = emulateApp();
    renderApp({ route: '/login' });
    fireEvent.click(await screen.findByRole('button', { name: 'Change server' }));
    expect(app.sentOf('changeServer')).toHaveLength(1);
  });

  it('is not there in a browser', async () => {
    await openMore();
    expect(screen.queryByRole('button', { name: 'Change server' })).not.toBeInTheDocument();
  });

  it('is not on the login page of a browser', async () => {
    renderApp({ route: '/login' });
    await screen.findByRole('button', { name: 'Sign in' });
    expect(screen.queryByRole('button', { name: 'Change server' })).not.toBeInTheDocument();
  });
});

describe('new version of the app', () => {
  const userAgent = (value: string) =>
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(value);
  const TITLE = 'New version of the app';

  it('is offered to an older app, and closed for good', async () => {
    emulateApp(); // 0.9.0 did not say its version
    const config = { chunkSizeBytes: 5_000_000, ...staticConfig };
    const open = () =>
      renderApp({ route: '/', session: makeUser(), routes: { 'GET /api/config': config } });
    const { unmount } = open();
    expect(await screen.findByText(TITLE)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Download the app/ })).toHaveAttribute(
      'href',
      'https://github.com/ivanerricis/easysend/releases/latest',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    unmount();

    open();
    await screen.findByRole('button', { name: 'Choose files' });
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });

  it('stays under "More" until the app is updated', async () => {
    emulateApp();
    userAgent('Mozilla/5.0 Chrome/140 EasySendApp/0.9.10');
    await openMore();
    expect(screen.getByRole('link', { name: new RegExp(TITLE) })).toBeInTheDocument();
  });

  it('is not offered to an app that is new enough, nor in a browser', async () => {
    const { unmount } = await openMore();
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    unmount();
    emulateApp();
    userAgent(`Mozilla/5.0 Chrome/140 EasySendApp/${APP_CHANGED_IN}`);
    await openMore();
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
  });
});

describe('update from the app', () => {
  it('starts it, tells how it goes and keeps the link when it fails', async () => {
    // From 0.12.0 the app can do it; this one is newer than the page expects, so pretend it is old.
    const app = emulateApp({ version: '0.12.0' });
    vi.spyOn(nativeAppModule, 'appUpdateAvailable').mockReturnValue(true);
    await openMore();
    fireEvent.click(screen.getByRole('button', { name: 'Update the app' }));
    expect(app.sentOf('update')).toEqual([{ type: 'update' }]);
    expect(screen.getByRole('button', { name: 'Downloading…' })).toBeDisabled();
    app.emit({ type: 'update', state: 'confirming' });
    expect(screen.getByRole('button', { name: 'Update the app' })).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    app.emit({ type: 'update', state: 'busy' });
    expect(screen.getByRole('alert')).toHaveTextContent('An upload is not over');
    // A state of a later app.
    app.emit({ type: 'update', state: 'something' });
    expect(screen.getByRole('alert')).toHaveTextContent('The update failed');
    expect(screen.getByRole('link', { name: /^Download the app/ })).toBeInTheDocument();
  });
});

describe('open in the app', () => {
  const android = () =>
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 16)');
  const link = () => screen.queryByRole('link', { name: 'Open in the EasySend app' });

  it('keeps the address of the page', async () => {
    android();
    renderApp({ route: '/login?returnTo=%2Ftransfers%2F1' });
    await screen.findByRole('button', { name: 'Sign in' });
    const href = link()?.getAttribute('href') ?? '';
    const address = new URL(href.replace(/^intent:/, 'https:')).searchParams.get('u');
    expect(address).toBe(`${window.location.origin}/login?returnTo=%2Ftransfers%2F1`);
    expect(href).toContain('package=io.github.ivanerricis.easysend;');
  });

  it('is not there in the app, on a computer or on other pages', async () => {
    const computer = renderApp({ route: '/login' });
    await screen.findByRole('button', { name: 'Sign in' });
    expect(link()).toBeNull();
    computer.unmount();
    android();
    const other = renderApp({ route: '/forgot-password' });
    await screen.findByRole('heading', { level: 1, name: /password/i });
    expect(link()).toBeNull();
    other.unmount();
    emulateApp();
    renderApp({ route: '/login' });
    await screen.findAllByRole('button', { name: 'Change server' });
    expect(link()).toBeNull();
  });
});

describe('logout', () => {
  it('tells the app once the server confirmed', async () => {
    const app = emulateApp();
    await openMore();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(app.sentOf('logout')).toHaveLength(1));
  });

  it('says nothing when an expired session is found out', async () => {
    const app = emulateApp();
    const { router } = renderApp({
      route: '/transfers',
      session: makeUser(),
      routes: {
        'GET /api/transfers': {
          status: 401,
          body: { error: { code: 'UNAUTHENTICATED', message: 'x', requestId: 'r' } },
        },
      },
    });
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
    expect(app.sentOf('logout')).toHaveLength(0);
  });

  it('says nothing when a half-done login is cancelled', async () => {
    const app = emulateApp();
    const { api } = renderApp({
      route: '/login',
      routes: { ...signedOut, 'POST /api/auth/login': { status: 'mfa_required' } },
    });
    fireEvent.change(await screen.findByLabelText(/^Email/), {
      target: { value: 'user@example.com' },
    });
    fireEvent.change(screen.getByLabelText(/^Password/, { selector: 'input' }), {
      target: { value: 'a long password' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel and go back' }));
    await waitFor(() => expect(api.callsTo('POST /api/auth/logout')).toHaveLength(1));
    await screen.findByRole('button', { name: 'Sign in' });
    expect(app.sentOf('logout')).toHaveLength(0);
  });
});

it('saves the recovery codes through the app, which cannot download a blob', async () => {
  const app = emulateApp();
  renderWithProviders(
    <RecoveryCodes codes={['aaaa-bbbb']} confirmed={false} onConfirmedChange={() => undefined} />,
  );
  fireEvent.click(await screen.findByRole('button', { name: /download/i }));
  const [message] = app.sentOf('saveText');
  expect(message?.name).toMatch(/\.txt$/);
  expect(message?.text).toContain('aaaa-bbbb');
});

function ThemeProbe() {
  const { setTheme } = useTheme();
  return useSession().isLoading ? null : (
    <button type="button" onClick={() => setTheme('dark')}>
      dark
    </button>
  );
}

describe('theme', () => {
  it('tells the app the background at start and at every change', async () => {
    const app = emulateApp();
    const context = { fillRect: () => undefined, getImageData: () => ({ data: [0, 0, 0, 255] }) };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D,
    );
    document.body.style.backgroundColor = 'rgb(0, 0, 0)';
    renderWithProviders(<ThemeProbe />);
    fireEvent.click(await screen.findByRole('button', { name: 'dark' }));
    document.body.style.backgroundColor = '';
    expect(app.sentOf('theme').at(0)).toMatchObject({ background: '#000000', dark: false });
    expect(app.sentOf('theme').at(-1)).toMatchObject({ dark: true });
  });
});
