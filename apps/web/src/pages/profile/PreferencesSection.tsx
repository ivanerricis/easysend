import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { SegmentedField } from '@/components/common/SegmentedField';
import { useLocale } from '@/i18n/LocaleProvider';
import { useTheme } from '@/theme/theme-context';
import { Section } from './Section';

const LOCALE_OPTIONS = [
  { value: 'it', label: 'Italiano', lang: 'it' },
  { value: 'en', label: 'English', lang: 'en' },
] as const;

const THEME_OPTIONS = ['light', 'dark', 'system', 'instance'] as const;
type ThemeOption = (typeof THEME_OPTIONS)[number];

export function PreferencesSection() {
  const { t } = useTranslation();
  const { locale, changeLocale } = useLocale();
  const { theme, source, setTheme } = useTheme();
  const base = useId();
  const currentTheme: ThemeOption = source === 'instance' ? 'instance' : theme;

  return (
    <Section
      title={t('profile.preferences.title')}
      description={t('profile.preferences.themeHelp')}
    >
      <div className="flex flex-wrap gap-x-8 gap-y-5">
        <div className="space-y-2 max-md:w-full">
          <p id={`${base}-lang`} className="text-sm font-medium">
            {t('profile.preferences.language')}
          </p>
          <SegmentedField
            id={`${base}-lang`}
            aria-labelledby={`${base}-lang`}
            className="md:min-w-56"
            value={locale}
            onValueChange={(value) => changeLocale(value === 'it' ? 'it' : 'en')}
            options={LOCALE_OPTIONS}
          />
        </div>
        <div className="space-y-2 max-md:w-full">
          <p id={`${base}-theme`} className="text-sm font-medium">
            {t('profile.preferences.theme')}
          </p>
          <SegmentedField
            id={`${base}-theme`}
            aria-labelledby={`${base}-theme`}
            className="md:max-lg:min-w-100 xl:min-w-100"
            value={currentTheme}
            onValueChange={(value) => {
              if (value === 'instance') setTheme(null);
              else if (value === 'light' || value === 'dark' || value === 'system') setTheme(value);
            }}
            options={THEME_OPTIONS.map((option) =>
              option === 'instance'
                ? {
                    value: option,
                    label: t('common.theme.instanceShort'),
                    name: t('common.theme.instance'),
                  }
                : { value: option, label: t(`common.theme.${option}`) },
            )}
          />
        </div>
      </div>
    </Section>
  );
}
