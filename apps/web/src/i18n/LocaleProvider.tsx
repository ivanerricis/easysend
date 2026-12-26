import { useTranslation } from 'react-i18next';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useAppearance } from '@/app/providers/AppearanceProvider';
import { useSession } from '@/app/providers/SessionProvider';
import { updateMe } from '@/lib/api/me';
import { readStorage, writeStorage } from '@/lib/storage';
import { hasErrorCode } from '@/lib/errors';
import { notifyError } from '@/lib/toast';
import i18next, {
  LOCALE_STORAGE_KEY,
  detectLocale,
  initialLocaleReady,
  isLocale,
  isLocaleLoaded,
  setLocale,
  type Locale,
} from '.';

interface LocaleContextValue {
  /** Active language. */
  locale: Locale;
  /** Explicit choice: persisted locally and, when logged in, saved to the profile. */
  changeLocale: (locale: Locale) => void;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

/**
 * Language resolution: the logged-in user's `locale`, then the stored choice, then the browser
 * (it* / en*), then the instance `defaultLocale`. Nothing is shown until the first language is
 * loaded; the providers above ask for the settings and the session meanwhile.
 */
export function LocaleProvider({ children }: { children: ReactNode }) {
  const { i18n } = useTranslation();
  const { defaultLocale } = useAppearance();
  const { user, setSessionUser } = useSession();
  const userLocale = user?.locale;
  const [ready, setReady] = useState(() => isLocaleLoaded(i18n.language));

  useEffect(() => {
    void initialLocaleReady.then(() => setReady(true));
  }, []);

  useEffect(() => {
    if (userLocale) {
      writeStorage(LOCALE_STORAGE_KEY, userLocale);
      void setLocale(userLocale, false);
    } else if (!isLocale(readStorage(LOCALE_STORAGE_KEY))) {
      void setLocale(detectLocale(defaultLocale), false);
    }
  }, [userLocale, defaultLocale]);

  const changeLocale = useCallback(
    (next: Locale) => {
      void setLocale(next);
      if (!user) return;
      const previous = user;
      setSessionUser({ ...user, locale: next });
      updateMe({ locale: next })
        .then((result) => setSessionUser(result.user))
        .catch((error: unknown) => {
          // The session is over: putting the user back would undo the redirect to the login.
          if (hasErrorCode(error, 'UNAUTHENTICATED')) return;
          setSessionUser(previous);
          notifyError(i18next.t('common.languageSaveFailed'));
        });
    },
    [user, setSessionUser],
  );

  const locale: Locale = i18n.language.startsWith('it') ? 'it' : 'en';
  const value = useMemo(() => ({ locale, changeLocale }), [locale, changeLocale]);
  return <LocaleContext.Provider value={value}>{ready ? children : null}</LocaleContext.Provider>;
}

export function useLocale(): LocaleContextValue {
  const value = useContext(LocaleContext);
  if (!value) throw new Error('useLocale must be used within LocaleProvider');
  return value;
}
