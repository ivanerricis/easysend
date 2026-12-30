import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { initialSessionState } from '@/features/upload/types';
import { UploadProgressPanel } from '@/pages/transfers/new/UploadProgressPanel';
import { emulateApp } from '@/test/native-app';
import { renderWithProviders } from '@/test/render';
import { AppWifiSection } from './AppWifiSection';

describe('upload only over Wi-Fi', () => {
  it('shows and changes the choice of the app', () => {
    const app = emulateApp({ version: '0.12.0' });
    renderWithProviders(<AppWifiSection />);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
    app.emit({ type: 'wifi', enabled: false, waiting: false });
    const control = screen.getByRole('switch', { name: 'Send only over Wi-Fi' });
    expect(control).not.toBeChecked();
    fireEvent.click(control);
    expect(app.sentOf('wifi')).toEqual([{ type: 'wifi' }, { type: 'wifi', enable: true }]);
    app.emit({ type: 'wifi', enabled: true, waiting: false });
    expect(control).toBeChecked();
  });

  it('is not there in an older app', () => {
    const app = emulateApp({ version: '0.11.0' });
    renderWithProviders(<AppWifiSection />);
    expect(app.sentOf('wifi')).toHaveLength(0);
  });

  it('tells it also after the files are sent, when nothing can be paused', () => {
    const app = emulateApp({ version: '0.12.0' });
    renderWithProviders(
      <UploadProgressPanel
        state={{ ...initialSessionState, phase: 'processing' }}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onCancel={vi.fn()}
        onRetry={vi.fn()}
        onBack={vi.fn()}
        background
      />,
    );
    app.emit({ type: 'wifi', enabled: true, waiting: true });
    expect(screen.getByRole('button', { name: 'Use mobile data too' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Pause' })).not.toBeInTheDocument();
  });

  it('tells why an upload waits, and lets it go on', () => {
    const app = emulateApp({ version: '0.12.0' });
    renderWithProviders(
      <UploadProgressPanel
        state={{ ...initialSessionState, phase: 'creating' }}
        onPause={vi.fn()}
        onResume={vi.fn()}
        onCancel={vi.fn()}
        onRetry={vi.fn()}
        onBack={vi.fn()}
        background
      />,
    );
    app.emit({ type: 'wifi', enabled: true, waiting: true });
    expect(screen.getByText('Waiting for Wi-Fi')).toBeInTheDocument();
    // The draft may not exist yet, and the wait may be long.
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use mobile data too' }));
    expect(app.sentOf('wifi').at(-1)).toEqual({ type: 'wifi', enable: false });
    app.emit({ type: 'wifi', enabled: false, waiting: false });
    expect(screen.queryByText('Waiting for Wi-Fi')).not.toBeInTheDocument();
  });
});
