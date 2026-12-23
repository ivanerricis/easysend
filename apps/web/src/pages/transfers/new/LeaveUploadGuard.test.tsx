import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { RouterProvider, createBrowserRouter } from 'react-router';
import '@/i18n';
import { LeaveUploadGuard } from './LeaveUploadGuard';

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 100)));

afterEach(() => window.history.replaceState(null, '', '/'));

// The history of a real browser moves later than `history.go()` returns: a memory router hides it.
describe('LeaveUploadGuard with the browser history', () => {
  it('the back button leaves after one confirmation', async () => {
    window.history.replaceState(null, '', '/before');
    const router = createBrowserRouter([
      { path: '/before', element: <p>before</p> },
      { path: '/upload', element: <LeaveUploadGuard active /> },
    ]);
    render(<RouterProvider router={router} />);
    await act(() => router.navigate('/upload'));

    act(() => window.history.back());
    await screen.findByRole('alertdialog');
    await settle();
    expect(window.location.pathname).toBe('/upload');

    const [, leave] = screen.getAllByRole('button');
    fireEvent.click(leave!);
    await settle();
    await waitFor(() => expect(screen.getByText('before')).toBeVisible());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(window.location.pathname).toBe('/before');
  });
});
