/** What the rest of the pages do inside the Android app, and not in a browser. */
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useSession } from '@/app/providers/SessionProvider';
import { RecoveryCodes } from '@/components/common/RecoveryCodes';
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
