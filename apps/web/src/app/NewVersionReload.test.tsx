import { act, fireEvent, render, screen } from '@testing-library/react';
import { Link, MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { NewVersionReload } from './NewVersionReload';

function setup(keep = false) {
  const reload = vi.fn();
  // A server that always has a new version.
  const check = vi.fn((isSafe: () => boolean = () => true) => {
    if (isSafe()) reload();
    return Promise.resolve();
  });
  render(
    <MemoryRouter>
      <NewVersionReload check={check} />
      <button type="button">Choose</button>
      <Link to="/transfers">Transfers</Link>
      {keep ? <span data-keep-page /> : null}
    </MemoryRouter>,
  );
  return reload;
}
const comeBack = () => act(() => void document.dispatchEvent(new Event('visibilitychange')));

describe('NewVersionReload', () => {
  it('loads the new version when the user comes back', () => {
    const reload = setup();
    expect(reload).not.toHaveBeenCalled();
    comeBack();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits for the next page once the user did something', () => {
    const reload = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Choose' }));
    comeBack();
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('link', { name: 'Transfers' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps a page with files or an upload', () => {
    const reload = setup(true);
    comeBack();
    expect(reload).not.toHaveBeenCalled();
  });
});
