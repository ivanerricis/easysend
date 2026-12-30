import { useEffect, useState } from 'react';
import { nativeAppSince, type AppUpdateState } from '@/lib/native-app';

/** The Android app installs its own new version, from 0.12.0; null when only the link can do it. */
export function useAppUpdate() {
  const [app] = useState(() => nativeAppSince('0.12.0'));
  const [state, setState] = useState<AppUpdateState | null>(null);

  useEffect(
    () =>
      app?.subscribe((message) => {
        if (message.type === 'update') setState(message.state);
      }),
    [app],
  );

  if (!app) return null;
  return {
    pending: state === 'downloading',
    /** What to tell the person, when there is something. */
    problem:
      state === 'downloading' || state === 'confirming' || state === 'cancelled' ? null : state,
    start: () => {
      setState('downloading');
      app.send({ type: 'update' });
    },
  };
}
