import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink } from '@/components/common/ExternalLink';
import { Notice } from '@/components/common/Notice';
import { Button } from '@/components/ui/button';
import { useAppUpdate } from '@/hooks/use-app-update';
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
  const update = useAppUpdate();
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
      <p>{t(update ? 'common.appUpdate.textInApp' : 'common.appUpdate.text')}</p>
      {update?.problem ? (
        <p role="alert">{t(`common.appUpdate.problem.${update.problem}`)}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {update ? (
          <Button
            type="button"
            onClick={update.start}
            disabled={update.pending}
            aria-busy={update.pending}
          >
            {t(update.pending ? 'common.appUpdate.updating' : 'common.appUpdate.update')}
          </Button>
        ) : null}
        {!update || update.problem ? (
          <ExternalLink href={APP_DOWNLOAD_URL}>{t('common.appUpdate.download')}</ExternalLink>
        ) : null}
        <Button type="button" variant="outline" onClick={dismiss}>
          {t('common.appUpdate.dismiss')}
        </Button>
      </div>
    </Notice>
  );
}
