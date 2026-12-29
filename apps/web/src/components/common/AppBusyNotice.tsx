import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { textLinkClass } from '@/components/common/link-class';
import { Notice } from '@/components/common/Notice';
import type { AppBusy } from '@/lib/native-app';

/** The Android app does one upload at a time, and the one going on is of another page. */
export function AppBusyNotice({ busy }: { busy: AppBusy }) {
  const { t } = useTranslation();
  return (
    <Notice tone="info" title={t('common.appBusy.title')} className="mb-6">
      <p>{t('common.appBusy.text')}</p>
      <Link to={busy.request === null ? '/' : `/r/${busy.request}`} className={textLinkClass}>
        {t('common.appBusy.show')}
      </Link>
    </Notice>
  );
}
