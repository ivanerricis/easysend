import { useEffect, useState } from 'react';
import { nativeAppSince, type AppWifiState } from '@/lib/native-app';

/** "Only over Wi-Fi" of the Android app, kept up to date; null elsewhere. The app keeps the choice. */
export function useAppWifi() {
  const [state, setState] = useState<AppWifiState | null>(null);

  useEffect(() => {
    const app = nativeAppSince('0.12.0');
    if (!app) return;
    const unsubscribe = app.subscribe((message) => {
      if (message.type === 'wifi') setState(message);
    });
    app.send({ type: 'wifi' });
    return unsubscribe;
  }, []);

  const enable = (value: boolean) =>
    nativeAppSince('0.12.0')?.send({ type: 'wifi', enable: value });
  return state && { ...state, enable };
}
