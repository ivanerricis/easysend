import { act, fireEvent, render, screen } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { useTabSwipe } from './useTabSwipe';

function Page() {
  useTabSwipe();
  return (
    <>
      <p>Text</p>
      <div data-slot="slider">Slider</div>
    </>
  );
}

function setup(route: string) {
  const router = createMemoryRouter([{ path: '*', element: <Page /> }], {
    initialEntries: [route],
  });
  render(<RouterProvider router={router} />);
  return () => router.state.location.pathname;
}

async function swipe(dx: number, { dy = 0, on = 'Text' } = {}) {
  const target = screen.getByText(on);
  await act(async () => {
    fireEvent.touchStart(target, { touches: [{ clientX: 200, clientY: 300 }] });
    fireEvent.touchEnd(target, {
      changedTouches: [{ clientX: 200 + dx, clientY: 300 + dy }],
    });
    await Promise.resolve();
  });
}

afterEach(() => document.body.removeAttribute('data-scroll-locked'));

describe('useTabSwipe', () => {
  it('goes through the tabs in both directions and stops at the ends', async () => {
    const path = setup('/');
    await swipe(120);
    expect(path()).toBe('/');
    for (const next of ['/transfers', '/requests', '/more', '/more']) {
      await swipe(-120);
      expect(path()).toBe(next);
    }
    await swipe(120);
    expect(path()).toBe('/requests');
  });

  it('counts a swipe that starts while the page is changing', async () => {
    const path = setup('/');
    const at = (x: number) => ({ clientX: x, clientY: 300 });
    await act(async () => {
      fireEvent.touchStart(document.body, { touches: [at(200)] });
      fireEvent.touchEnd(document.body, { changedTouches: [at(80)] });
      fireEvent.touchStart(document.body, { touches: [at(200)] });
      await Promise.resolve();
    });
    expect(path()).toBe('/transfers');
    await act(async () => {
      fireEvent.touchEnd(document.body, { changedTouches: [at(80)] });
      await Promise.resolve();
    });
    expect(path()).toBe('/requests');
  });

  it('ignores short, slanted and foreign gestures', async () => {
    const path = setup('/transfers');
    await swipe(-40);
    await swipe(-120, { dy: 90 });
    await swipe(-120, { on: 'Slider' });
    document.body.setAttribute('data-scroll-locked', '1');
    await swipe(-120);
    expect(path()).toBe('/transfers');
  });

  it('does not drop the chosen files', async () => {
    const path = setup('/');
    const keep = document.body.appendChild(document.createElement('span'));
    keep.dataset['keepPage'] = 'files';
    await swipe(-120);
    expect(path()).toBe('/');
    keep.remove();
  });

  it('is only for the pages of the tabs', async () => {
    const path = setup('/transfers/abc');
    await swipe(-120);
    expect(path()).toBe('/transfers/abc');
  });
});
