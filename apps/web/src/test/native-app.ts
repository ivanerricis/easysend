import { act } from '@testing-library/react';
import { vi } from 'vitest';
import type { PageMessage } from '@/lib/native-app';

type Listener = (event: { data: unknown }) => void;

/**
 * Makes the page believe the Android app shows it; undone after each test. `sent` holds what the
 * page told the app, `emit` delivers a message of the app.
 */
export function emulateApp({ version }: { version?: string } = {}) {
  const listeners = new Set<Listener>();
  const sent: PageMessage[] = [];
  vi.stubGlobal('easysendApp', {
    postMessage: (message: string) => sent.push(JSON.parse(message) as PageMessage),
    addEventListener: (_type: string, listener: Listener) => listeners.add(listener),
    removeEventListener: (_type: string, listener: Listener) => listeners.delete(listener),
  });
  if (version) {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(`Chrome/140 EasySendApp/${version}`);
  }
  // jsdom has no canvas and complains when asked for one.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

  const emit = (message: unknown) =>
    act(() => {
      const data = typeof message === 'string' ? message : JSON.stringify(message);
      for (const listener of [...listeners]) listener({ data });
    });
  const sentOf = <T extends PageMessage['type']>(type: T) =>
    sent.filter((message): message is Extract<PageMessage, { type: T }> => message.type === type);
  return {
    sent,
    sentOf,
    emit,
    /** Messages of the send page only: the theme is sent by every page. */
    upload: () => sent.filter((message) => message.type !== 'theme'),
  };
}

export const appFile = (id: string, name: string, size = 100, path = '') => ({
  id,
  name,
  size,
  type: 'image/jpeg',
  lastModified: 1,
  path,
});
