import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink } from '@/components/common/ExternalLink';
import { Notice } from '@/components/common/Notice';
import { Button } from '@/components/ui/button';
import { APP_CHANGED_IN, APP_DOWNLOAD_URL, appUpdateAvailable } from '@/lib/native-app';

const DISMISSED_KEY = 'easysend-app-update';

function wasDismissed(): boolean {
  try {
    return localStorage.getItem(DISMISSED_KEY) === APP_CHANGED_IN;
  } catch {
    return false;
  }
}

/** Inside an old Android app: tells that a newer one exists, until it is closed for that version. */
export function AppUpdateNotice() {
  const { t } = useTranslation();
  const [shown, setShown] = useState(() => appUpdateAvailable() && !wasDismissed());
  if (!shown) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISSED_KEY, APP_CHANGED_IN);
    } catch {
      // No storage: it comes back the next time.
    }
    setShown(false);
  };
  return (
    <Notice tone="info" role="none" title={t('common.appUpdate.title')} className="mb-6">
      <p>{t('common.appUpdate.text')}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <ExternalLink href={APP_DOWNLOAD_URL}>{t('common.appUpdate.download')}</ExternalLink>
        <Button type="button" variant="outline" onClick={dismiss}>
          {t('common.appUpdate.dismiss')}
        </Button>
      </div>
    </Notice>
  );
}
