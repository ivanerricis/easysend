import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useAppWifi } from '@/hooks/use-app-wifi';
import { Section } from './Section';

/** Only in the Android app: the uploads wait while the phone is on mobile data. */
export function AppWifiSection() {
  const { t } = useTranslation();
  const wifi = useAppWifi();
  if (!wifi) return null;
  return (
    <Section title={t('profile.appWifi.title')} description={t('profile.appWifi.description')}>
      <div className="flex min-h-11 items-center justify-between gap-4">
        <Label htmlFor="app-wifi">{t('profile.appWifi.label')}</Label>
        <Switch id="app-wifi" checked={wifi.enabled} onCheckedChange={wifi.enable} />
      </div>
    </Section>
  );
}
