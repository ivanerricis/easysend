import { SEARCH_MAX_LENGTH } from '@easysend/shared';
import { Search, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SelectInput, type SelectOptionItem } from '@/components/common/SelectInput';
import { usePhoneShell } from '@/components/layout/shell-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

export interface ListFilter {
  id: string;
  label: string;
  /** `''` = no filter. */
  value: string;
  options: readonly SelectOptionItem[];
  onChange: (value: string) => void;
  /** Placement in the grid from `md` up. */
  className?: string;
}

interface ListFiltersProps {
  /** Accessible name of the search region. */
  label: string;
  search: {
    id: string;
    label: string;
    placeholder: string;
    value: string;
    onChange: (value: string) => void;
    className?: string;
  };
  filters: readonly ListFilter[];
  /** Removes every filter (not the search text). */
  onClear: () => void;
  /** Labels above the controls instead of a search icon and hidden labels. */
  showLabels?: boolean;
  /** Grid of the controls from `md` up. */
  className?: string;
}

/**
 * Search box and filters of a list. From `md` up everything is in a row; on phones the filters are
 * in a sheet behind one button that says how many are on. Each control exists once: same ids.
 */
export function ListFilters({
  label,
  search,
  filters,
  onClear,
  showLabels,
  className,
}: ListFiltersProps) {
  const { t } = useTranslation();
  const phone = usePhoneShell();
  const [open, setOpen] = useState(false);
  const icon = phone || !showLabels;
  const active = filters.filter((filter) => filter.value !== '').length;

  const searchBox = (
    <div
      className={cn(phone ? 'min-w-0 flex-1' : search.className, icon ? 'relative' : 'space-y-1.5')}
    >
      <Label htmlFor={search.id} className={icon ? 'sr-only' : 'text-sm font-medium'}>
        {search.label}
      </Label>
      {icon ? (
        <Search
          aria-hidden="true"
          className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
        />
      ) : null}
      <Input
        id={search.id}
        type="search"
        autoComplete="off"
        value={search.value}
        maxLength={SEARCH_MAX_LENGTH}
        placeholder={search.placeholder}
        onChange={(event) => search.onChange(event.target.value)}
        className={icon ? 'pl-9' : undefined}
      />
    </div>
  );

  const controls = filters.map((filter) => (
    <div
      key={filter.id}
      className={cn(phone || showLabels ? 'space-y-1.5' : '', phone ? '' : filter.className)}
    >
      <Label
        htmlFor={filter.id}
        className={phone || showLabels ? 'text-sm font-medium' : 'sr-only'}
      >
        {filter.label}
      </Label>
      <SelectInput
        id={filter.id}
        value={filter.value}
        onValueChange={filter.onChange}
        options={filter.options}
      />
    </div>
  ));

  return (
    <form
      role="search"
      aria-label={label}
      onSubmit={(event) => event.preventDefault()}
      className={phone ? 'flex gap-2' : cn('mb-6 grid gap-3', className)}
    >
      {searchBox}
      {phone ? (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger asChild>
            <Button type="button" variant="outline">
              <SlidersHorizontal aria-hidden="true" />
              {t('common.filters.title')}{' '}
              {active > 0 ? (
                <span className="bg-primary text-primary-foreground min-w-5 rounded-xs px-1 text-center text-xs leading-5 tabular-nums">
                  {active}{' '}
                  <span className="sr-only">{t('common.filters.active', { count: active })}</span>
                </span>
              ) : null}
            </Button>
          </SheetTrigger>
          <SheetContent
            side="bottom"
            showCloseButton={false}
            className="max-h-[85dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)]"
          >
            <SheetHeader className="pb-2">
              <SheetTitle className="text-lg font-semibold">{t('common.filters.title')}</SheetTitle>
              <SheetDescription className="sr-only">{label}</SheetDescription>
            </SheetHeader>
            <div className="space-y-4 px-4">{controls}</div>
            <div className="flex gap-2 p-4 pt-6">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                disabled={active === 0}
                onClick={onClear}
              >
                {t('common.filters.clear')}
              </Button>
              <Button type="button" className="flex-1" onClick={() => setOpen(false)}>
                {t('common.filters.show')}
              </Button>
            </div>
          </SheetContent>
        </Sheet>
      ) : (
        controls
      )}
    </form>
  );
}
