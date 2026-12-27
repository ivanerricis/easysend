import { vi } from 'vitest';

/** Makes `useIsMobile` answer as on a phone (jsdom has no `matchMedia`); undone after each test. */
export function emulatePhone(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}
