import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { textLinkClass } from '@/components/common/link-class';
import { APP_DOWNLOAD_URL, nativeApp } from '@/lib/native-app';

/** Public pages that people reach from a link and may want in the app. */
const PAGES = /^\/(login|d\/[^/]+|r\/[^/]+)\/?$/;

/**
 * Link for Chrome and the other Android browsers. The package keeps the address, which can hold the
 * token of a link, away from other apps; without the app the browser opens the download page.
 */
export function openInAppHref(url: string): string {
  return (
    `intent://open?u=${encodeURIComponent(url)}#Intent;scheme=easysend;` +
    `package=io.github.ivanerricis.easysend;` +
    `S.browser_fallback_url=${encodeURIComponent(APP_DOWNLOAD_URL)};end`
  );
}

/** "Open in the app", in a browser of an Android phone. The system cannot do it by itself: see PROTOCOL.md. */
export function OpenInAppLink() {
  const { t } = useTranslation();
  const { pathname, search } = useLocation();
  if (!PAGES.test(pathname) || nativeApp() || !/\bAndroid\b/.test(navigator.userAgent)) return null;
  return (
    <a
      href={openInAppHref(window.location.origin + pathname + search)}
      className={`${textLinkClass} text-muted-foreground mt-6 text-sm`}
    >
      {t('common.openInApp')}
    </a>
  );
}
