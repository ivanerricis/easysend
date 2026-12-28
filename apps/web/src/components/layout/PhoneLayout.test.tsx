import { staticConfig } from '@easysend/shared';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeTransferDetail } from '@/features/upload/fixtures';
import { emulatePhone } from '@/test/phone';
import { makeAdmin, makeUser, renderApp } from '@/test/render';

const config = { chunkSizeBytes: 5_000_000, ...staticConfig };

describe('layout on phones', () => {
  beforeEach(emulatePhone);

  it('has one navigation with four entries and marks the current one', async () => {
    renderApp({ route: '/transfers', session: makeUser() });
    const nav = await screen.findByRole('navigation', { name: 'Main navigation' });
    const links = within(nav).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      'Send',
      'Transfers',
      'Receive files',
      'More',
    ]);
    expect(within(nav).getByRole('link', { current: 'page' })).toHaveTextContent('Transfers');
    expect(screen.queryByRole('button', { name: /^User menu/ })).toBeNull();
  });

  it('lists every admin page under More, settings included', async () => {
    renderApp({ route: '/more', session: makeAdmin() });
    expect(await screen.findByRole('heading', { level: 1, name: 'More' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const hrefs = within(screen.getByRole('main'))
      .getAllByRole('link')
      .map((link) => link.getAttribute('href'));
    expect(hrefs).toEqual([
      '/profile',
      '/admin/users',
      '/admin/transfers',
      '/admin/storage',
      '/admin/appearance',
      '/admin/settings/general',
      '/admin/settings/email',
      '/admin/settings/cloudflare',
      '/admin/settings/updates',
      '/admin/settings/storage',
    ]);
  });

  it('hides the admin pages from users', async () => {
    renderApp({ route: '/more', session: makeUser() });
    await screen.findByRole('heading', { level: 1, name: 'More' });
    expect(screen.queryByRole('link', { name: 'Users' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull();
  });

  it('goes back from a page without its own tab', async () => {
    const { router } = renderApp({ route: '/profile', session: makeUser() });
    const back = await screen.findByRole('link', { name: 'Back to More' });
    expect(screen.getByRole('link', { current: 'page' })).toHaveTextContent('More');
    fireEvent.click(back);
    await waitFor(() => expect(router.state.location.pathname).toBe('/more'));
  });

  it('has a title bar only on the pages without a tab', async () => {
    const { router } = renderApp({ route: '/more', session: makeUser() });
    expect(await screen.findByRole('heading', { level: 1, name: 'More' })).toHaveClass('sr-only');
    await act(() => router.navigate('/profile'));
    expect(await screen.findByRole('heading', { level: 1, name: 'Profile' })).not.toHaveClass(
      'sr-only',
    );
  });

  it('opens the option row of an invalid field', async () => {
    renderApp({
      route: '/',
      session: makeUser(),
      routes: { 'GET /api/config': config },
    });
    const row = await screen.findByRole('button', { name: /^Download limit/ });
    fireEvent.click(row);
    fireEvent.change(screen.getByRole('textbox', { name: /^Download limit/ }), {
      target: { value: 'abc' },
    });
    fireEvent.click(row);
    expect(screen.queryByRole('textbox', { name: /^Download limit/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    const [summary] = await screen.findAllByRole('alert');
    fireEvent.click(within(summary!).getByRole('link'));
    expect(screen.getByRole('textbox', { name: /^Download limit/ })).toHaveFocus();
  });

  it('keeps the filters in a sheet and says how many are on', async () => {
    const { router } = renderApp({
      route: '/transfers?status=active&mode=link',
      session: makeUser(),
      routes: { 'GET /api/transfers': { items: [], total: 0, page: 1, pageSize: 20 } },
    });
    fireEvent.click(await screen.findByRole('button', { name: /^Filters\s+2 active$/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Filters' });
    expect(within(sheet).getAllByRole('combobox')).toHaveLength(3);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(router.state.location.search).toBe(''));
  });

  it('leaves the detail page after deleting the transfer from its menu', async () => {
    const { router } = renderApp({
      route: '/transfers/t1',
      session: makeUser(),
      routes: {
        'GET /api/transfers/t1': makeTransferDetail({ id: 't1', title: 'Holiday' }),
        'GET /api/transfers/t1/downloads': { items: [], total: 0, page: 1, pageSize: 20 },
        'DELETE /api/transfers/t1': { ok: true },
        'GET /api/transfers': { items: [], total: 0, page: 1, pageSize: 20 },
      },
    });
    fireEvent.pointerDown(await screen.findByRole('button', { name: 'Actions for Holiday' }), {
      button: 0,
      ctrlKey: false,
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/transfers'));
  });
});

it('sends /more to the home page on a wide screen, where the sidebar has it all', async () => {
  const { router } = renderApp({ route: '/more', session: makeUser() });
  await waitFor(() => expect(router.state.location.pathname).toBe('/'));
});
