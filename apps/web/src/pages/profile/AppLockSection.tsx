import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { nativeAppForPasskeys, type AppLockState } from '@/lib/native-app';
import { Section } from './Section';

/** Only in the Android app: it asks for the fingerprint when it is opened. The app keeps the choice. */
export function AppLockSection() {
  const { t } = useTranslation();
  const [state, setState] = useState<AppLockState | null>(null);

  useEffect(() => {
    const app = nativeAppForPasskeys();
    if (!app) return;
    const unsubscribe = app.subscribe((message) => {
      if (message.type === 'lock') setState(message);
    });
    app.send({ type: 'lock' });
    return unsubscribe;
  }, []);

  if (!state) return null;
  return (
    <Section title={t('profile.appLock.title')} description={t('profile.appLock.description')}>
      <div className="flex min-h-11 items-center justify-between gap-4">
        <Label htmlFor="app-lock">{t('profile.appLock.label')}</Label>
        <Switch
          id="app-lock"
          checked={state.enabled}
          disabled={!state.available}
          aria-describedby={state.available ? undefined : 'app-lock-help'}
          // The app asks for the fingerprint first, then answers with the new state.
          onCheckedChange={(enable) => nativeAppForPasskeys()?.send({ type: 'lock', enable })}
        />
      </div>
      {state.available ? null : (
        <p id="app-lock-help" className="text-muted-foreground text-sm">
          {t('profile.appLock.unavailable')}
        </p>
      )}
    </Section>
  );
}
