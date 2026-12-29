import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { emulateApp } from '@/test/native-app';
import { renderWithProviders } from '@/test/render';
import { AppLockSection } from './AppLockSection';

describe('AppLockSection', () => {
  it('shows what the app says, and asks it for the change', async () => {
    const app = emulateApp({ version: '0.11.0' });
    renderWithProviders(<AppLockSection />);
    expect(app.sentOf('lock')).toEqual([{ type: 'lock' }]);
    app.emit({ type: 'lock', available: true, enabled: false });
    const lock = await screen.findByRole('switch', { name: 'Ask when the app opens' });
    fireEvent.click(lock);
    expect(app.sentOf('lock').at(-1)).toEqual({ type: 'lock', enable: true });
    // Not before the person has shown the fingerprint.
    expect(lock).not.toBeChecked();
    app.emit({ type: 'lock', available: true, enabled: true });
    expect(lock).toBeChecked();
  });

  it('explains that the phone needs a screen lock', async () => {
    const app = emulateApp({ version: '0.11.0' });
    renderWithProviders(<AppLockSection />);
    app.emit({ type: 'lock', available: false, enabled: false });
    expect(await screen.findByRole('switch')).toBeDisabled();
    expect(screen.getByText(/Set a screen lock/)).toBeInTheDocument();
  });

  it('is not there in an older app nor in a browser', () => {
    const app = emulateApp({ version: '0.10.0' });
    renderWithProviders(<AppLockSection />);
    expect(app.sentOf('lock')).toHaveLength(0);
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });
});
