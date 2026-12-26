import { notifyManager } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { AppProviders } from '@/app/AppProviders';
import { createQueryClient } from '@/app/query';
import { appRoutes } from '@/app/router';
import {
  TEST_CSRF,
  apiError,
  makeAdmin,
  makePublicSettings,
  makeUser,
  mockApi,
  renderApp,
} from '@/test/render';

describe('page that fails', () => {
  it('shows a translated error with a way out', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const Broken = () => {
      throw new Error('boom');
    };
    mockApi({
      'GET /api/public/settings': makePublicSettings(),
      'GET /api/auth/session': { authenticated: false },
    });
    const router = createMemoryRouter([
      { ...appRoutes[0], index: false, children: [{ path: '*', element: <Broken /> }] },
    ]);
    render(
      <AppProviders queryClient={createQueryClient()}>
        <RouterProvider router={router} />
      </AppProviders>,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Something went wrong' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reload the page' })).toBeVisible();
    expect(screen.queryByText(/boom/)).toBeNull();
    logged.mockRestore();
  });
});

describe('route guards', () => {
  it('sends everything to /setup while the setup is incomplete', async () => {
    const { router } = renderApp({
      route: '/transfers',
      publicSettings: { setupCompleted: false },
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Setup' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/setup');
  });

  it('redirects /setup to the app once the setup is complete', async () => {
    const { router } = renderApp({ route: '/setup', session: makeUser() });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Send files' }),
    ).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/');
  });

  it('sends anonymous visitors to /login with returnTo', async () => {
    const { router } = renderApp({ route: '/transfers' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(router.state.location.search).toBe('?returnTo=%2Ftransfers');
  });

  it('drops the data of the user when the session expires', async () => {
    const { router, queryClient } = renderApp({
      route: '/transfers',
      session: makeUser(),
      routes: {
        'GET /api/transfers': () => ({
          status: 401,
          body: { error: { code: 'UNAUTHENTICATED', message: 'Expired', requestId: 'r' } },
        }),
      },
    });
    queryClient.setQueryData(['requests', 'list', {}], { items: ['private'] });
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
    expect(queryClient.getQueryData(['requests', 'list', {}])).toBeUndefined();
  });

  it('goes to the login once when the session expires, without bouncing back', async () => {
    // The login page is already loaded, and the providers hear about the logout late.
    await import('@/pages/auth/LoginPage');
    notifyManager.setScheduler((callback) => setTimeout(callback, 30));
    try {
      const { router } = renderApp({
        route: '/transfers?page=2',
        session: makeUser(),
        routes: { 'GET /api/transfers': apiError(401, 'UNAUTHENTICATED') },
      });
      const visited: string[] = [];
      router.subscribe(({ location }) => visited.push(location.pathname + location.search));
      expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(visited).toEqual(['/login?returnTo=%2Ftransfers%3Fpage%3D2']);
    } finally {
      notifyManager.setScheduler((callback) => setTimeout(callback, 0));
    }
  });

  it('offers a retry, not the login, when the server cannot tell who is logged in', async () => {
    let down = true;
    const user = makeUser();
    const { router } = renderApp({
      route: '/transfers',
      routes: {
        'GET /api/auth/session': () =>
          down
            ? apiError(502, 'INTERNAL_ERROR')
            : { authenticated: true, user, csrfToken: TEST_CSRF },
        'GET /api/transfers': { items: [], page: 1, pageSize: 20, total: 0 },
      },
    });
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(router.state.location.pathname).toBe('/transfers');
    down = false;
    fireEvent.click(retry);
    expect(await screen.findByRole('heading', { level: 1, name: 'Transfers' })).toBeVisible();
  });

  it('stays signed in when the logout fails and forgets the uploads when it works', async () => {
    let down = true;
    localStorage.setItem('easysend-draft', '{"title":"private"}');
    const { router } = renderApp({
      route: '/profile',
      session: makeUser(),
      routes: {
        'POST /api/auth/logout': () => (down ? apiError(502, 'INTERNAL_ERROR') : { status: 204 }),
      },
    });
    const signOut = async () => {
      const menu = await screen.findByRole('button', { name: /^User menu/ });
      fireEvent.keyDown(menu, { key: 'Enter' });
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    };
    await signOut();
    expect((await screen.findAllByText(/you are still signed in/)).length).toBeGreaterThan(0);
    expect(router.state.location.pathname).toBe('/profile');
    expect(localStorage.getItem('easysend-draft')).not.toBeNull();

    down = false;
    await signOut();
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    expect(localStorage.getItem('easysend-draft')).toBeNull();
  });

  it('goes to the login once at logout, without the page the user was on', async () => {
    await import('@/pages/auth/LoginPage');
    const { router } = renderApp({
      route: '/profile',
      session: makeUser(),
      routes: { 'POST /api/auth/logout': { status: 204 } },
    });
    const menu = await screen.findByRole('button', { name: /^User menu/ });
    fireEvent.keyDown(menu, { key: 'Enter' });
    const signOut = await screen.findByRole('menuitem', { name: 'Sign out' });
    const visited: string[] = [];
    router.subscribe(({ location }) => visited.push(location.pathname + location.search));
    notifyManager.setScheduler((callback) => setTimeout(callback, 30));
    try {
      fireEvent.click(signOut);
      expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(visited).toEqual(['/login']);
    } finally {
      notifyManager.setScheduler((callback) => setTimeout(callback, 0));
    }
  });

  it('shows the 404 page to non-admins on admin routes', async () => {
    renderApp({ route: '/admin/users', session: makeUser() });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
    ).toBeInTheDocument();
  });

  it('lets admins in and redirects /admin to the users page', async () => {
    const { router } = renderApp({ route: '/admin', session: makeAdmin() });
    expect(await screen.findByRole('heading', { level: 1, name: 'Users' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/admin/users');
  });

  it('renders the public download route without a session', async () => {
    renderApp({ route: '/d/some-token' });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Download files' }),
    ).toBeInTheDocument();
  });

  it('shows the 404 page for unknown URLs', async () => {
    renderApp({ route: '/nope' });
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Page not found' }),
    ).toBeInTheDocument();
  });
});

describe('app layout', () => {
  it('shows the admin group only to admins', async () => {
    const user = renderApp({ route: '/transfers', session: makeUser() });
    await screen.findByRole('heading', { level: 1, name: 'Transfers' });
    expect(screen.getByRole('link', { name: 'Send' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Appearance' })).not.toBeInTheDocument();
    user.unmount();

    renderApp({ route: '/transfers', session: makeAdmin() });
    await screen.findByRole('heading', { level: 1, name: 'Transfers' });
    for (const name of ['Users', 'All transfers', 'Storage', 'Appearance']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
    // Settings is a collapsible submenu, not a link.
    expect(screen.getByRole('button', { name: 'Settings' })).toBeInTheDocument();
  });

  it('marks the active link with aria-current and has landmarks', async () => {
    renderApp({ route: '/transfers', session: makeUser() });
    await screen.findByRole('heading', { level: 1, name: 'Transfers' });
    const active = screen.getByRole('link', { name: 'Transfers' });
    expect(active).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Send' })).not.toHaveAttribute('aria-current');
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
  });
});
