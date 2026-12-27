import { Globe } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SelectInput } from '@/components/common/SelectInput';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useIsMobile } from '@/hooks/use-mobile';
import { useLocale } from '@/i18n/LocaleProvider';
import { SUPPORTED_LOCALES } from '@/i18n';
import { LOCALE_NAMES, LocaleRadioGroup } from './LocaleRadioGroup';

const OPTIONS = SUPPORTED_LOCALES.map((option) => ({
  value: option,
  label: LOCALE_NAMES[option],
  lang: option,
}));

/** Language select with a visually hidden label (44px high); a compact menu on phones. Saves to the profile when logged in. */
export function LanguageSwitcher({ className }: { className?: string }) {
  const { t } = useTranslation();
  const { locale, changeLocale } = useLocale();
  const phone = useIsMobile();

  if (phone) {
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" className={className}>
            <Globe aria-hidden="true" className="size-5" />
            <span className="sr-only">{t('common.language.label')}: </span>
            {locale.toUpperCase()}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <LocaleRadioGroup />
        </DropdownMenuContent>
      </DropdownMenu>
    );
  }

  return (
    <div className={className}>
      <label htmlFor="language-select" className="sr-only">
        {t('common.language.label')}
      </label>
      <SelectInput
        id="language-select"
        value={locale}
        options={OPTIONS}
        onValueChange={(next) => changeLocale(next === 'it' ? 'it' : 'en')}
        className="w-auto min-w-28"
      />
    </div>
  );
}
