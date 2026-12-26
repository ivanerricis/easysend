import i18next from 'i18next';
import { initReactI18next } from 'react-i18next';
import { readStorage, writeStorage } from '@/lib/storage';

export const SUPPORTED_LOCALES = ['it', 'en'] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const LOCALE_STORAGE_KEY = 'easysend-locale';

/**
 * Translations of a language, loaded on demand: a visitor only downloads the one in use. Each
 * namespace is a file in `locales/<lng>/<name>.json`, listed in `locales/<lng>/index.ts` and
 * nested under its name inside the single i18next `translation` resource: keys read
 * `common.save`, `auth.title`, ... with the default `t`.
 */
const loaders = {
  it: () => import('./locales/it'),
  en: () => import('./locales/en'),
} satisfies Record<Locale, () => Promise<{ default: object }>>;

export function isLocale(value: string | null | undefined): value is Locale {
  return value === 'it' || value === 'en';
}

/** Stored override, then the browser languages (it* / en*), otherwise `fallback`. */
export function detectLocale(fallback: Locale = 'en'): Locale {
  const stored = readStorage(LOCALE_STORAGE_KEY);
  if (isLocale(stored)) return stored;
  for (const language of navigator.languages ?? [navigator.language]) {
    const code = language.toLowerCase();
    if (code.startsWith('it')) return 'it';
    if (code.startsWith('en')) return 'en';
  }
  return fallback;
}

export const isLocaleLoaded = (locale: string): boolean =>
  i18next.hasResourceBundle(locale, 'translation');

export async function loadLocale(locale: Locale): Promise<void> {
  if (isLocaleLoaded(locale)) return;
  const { default: translations } = await loaders[locale]();
  i18next.addResourceBundle(locale, 'translation', translations);
}

/** The last locale asked for: a slower download of an earlier one must not win. */
let requested: Locale | undefined;

/**
 * Applies a locale once its translations are here (if they cannot be downloaded the current one
 * stays); `persist` also stores it as the visitor's explicit choice.
 */
export async function setLocale(locale: Locale, persist = true): Promise<void> {
  if (persist) writeStorage(LOCALE_STORAGE_KEY, locale);
  requested = locale;
  try {
    await loadLocale(locale);
  } catch {
    return;
  }
  if (requested === locale) await i18next.changeLanguage(locale);
}

function syncHtmlLang(locale: string): void {
  document.documentElement.lang = locale;
}

const initialLocale = detectLocale();

void i18next.use(initReactI18next).init({
  resources: {},
  lng: initialLocale,
  // Both languages have the same keys (tested), so there is nothing to fall back to.
  fallbackLng: false,
  supportedLngs: SUPPORTED_LOCALES,
  interpolation: { escapeValue: false },
});

syncHtmlLang(i18next.language);
i18next.on('languageChanged', syncHtmlLang);

/** Settles when the first language is loaded, or could not be. `LocaleProvider` waits for it. */
export const initialLocaleReady: Promise<void> = loadLocale(initialLocale).catch(() => undefined);

export default i18next;
