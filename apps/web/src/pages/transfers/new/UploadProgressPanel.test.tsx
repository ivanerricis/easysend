import { act, fireEvent, renderHook, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  initialSessionState,
  type FileStatus,
  type UploadSessionState,
} from '@/features/upload/types';
import { sessionReducer } from '@/features/upload/types';
import * as metrics from '@/features/upload/metrics';
import { renderWithProviders } from '@/test/render';
import { UploadProgressPanel, useProgressAnnouncement } from './UploadProgressPanel';

function stateWith(statuses: FileStatus[]): UploadSessionState {
  return {
    ...initialSessionState,
    phase: 'uploading',
    transferId: 't1',
    files: statuses.map((status, index) => ({
      key: String(index),
      name: `f${index}.txt`,
      path: '',
      size: 1000,
      sent: status === 'uploaded' ? 1000 : 0,
      status,
    })),
  };
}

describe('useProgressAnnouncement', () => {
  it('names the file that just completed, in whatever order files complete', () => {
    const { result, rerender } = renderHook(({ state }) => useProgressAnnouncement(state), {
      initialProps: { state: stateWith(['uploading', 'uploading', 'uploading']) },
    });
    rerender({ state: stateWith(['uploading', 'uploading', 'uploaded']) });
    expect(result.current).toContain('f2.txt');
    rerender({ state: stateWith(['uploaded', 'uploading', 'uploaded']) });
    expect(result.current).toContain('f0.txt');
  });
});

describe('UploadProgressPanel', () => {
  it('asks to choose again a failed file that the browser no longer has', () => {
    const state = stateWith(['uploaded', 'error']);
    state.phase = 'error';
    state.files[1] = { ...state.files[1]!, needsPick: true, size: 3 };
    const onRetry = vi.fn();
    const noop = () => undefined;
    renderWithProviders(
      <UploadProgressPanel
        state={state}
        onPause={noop}
        onResume={noop}
        onCancel={noop}
        onRetry={onRetry}
        onBack={noop}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    const input = screen.getByTestId('retry-input');
    fireEvent.change(input, { target: { files: [new File(['no'], 'other.txt')] } });
    expect(screen.getByText(/not found among/i)).toHaveTextContent('f1.txt');
    expect(onRetry).not.toHaveBeenCalled();
    const file = new File(['abc'], 'f1.txt');
    fireEvent.change(input, { target: { files: [file] } });
    expect(onRetry).toHaveBeenCalledWith([{ file, path: '' }]);
  });

  it('draws again only the row of the file that moved', async () => {
    let state = stateWith(['uploading', ...Array.from({ length: 50 }, () => 'queued' as const)]);
    let update: (next: UploadSessionState) => void = () => undefined;
    const noop = () => undefined;
    function Harness() {
      const [current, setCurrent] = useState(state);
      update = setCurrent;
      return (
        <UploadProgressPanel
          state={current}
          onPause={noop}
          onResume={noop}
          onCancel={noop}
          onRetry={noop}
          onBack={noop}
        />
      );
    }
    renderWithProviders(<Harness />);
    await screen.findByText('f50.txt');

    const percentOf = vi.spyOn(metrics, 'percentOf');
    state = sessionReducer(state, { type: 'progress', index: 0, sent: 500, speed: 1 });
    act(() => update(state));
    expect(screen.getByText(/50%$/)).toBeInTheDocument();
    // The totals (panel and announcement, twice after its effect) and one row, not 51.
    expect(percentOf.mock.calls.length).toBeLessThan(10);
  });
});
