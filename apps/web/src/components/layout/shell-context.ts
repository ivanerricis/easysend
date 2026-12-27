import { createContext, useContext } from 'react';

/**
 * True inside the logged-in area on a phone: `PageHeader` becomes the title bar of the screen and
 * the navigation is the bottom bar.
 */
export const PhoneShellContext = createContext(false);

export function usePhoneShell(): boolean {
  return useContext(PhoneShellContext);
}
