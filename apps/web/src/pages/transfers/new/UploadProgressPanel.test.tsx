import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  initialSessionState,
  type FileStatus,
  type UploadSessionState,
} from '@/features/upload/types';
import { useProgressAnnouncement } from './UploadProgressPanel';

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
