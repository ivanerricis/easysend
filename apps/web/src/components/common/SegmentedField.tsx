import type { ReactNode } from 'react';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { cn } from '@/lib/utils';

export interface SegmentOption {
  value: string;
  /** Visible text, short. */
  label: ReactNode;
  /** Longer accessible name; it must contain the visible text (WCAG 2.5.3). */
  name?: string;
  lang?: string;
}

interface SegmentedFieldProps {
  /** Prefix of the ids of the radios: `<id>-<value>`. */
  id: string;
  options: readonly SegmentOption[];
  value: string;
  onValueChange: (value: string) => void;
  name?: string;
  disabled?: boolean;
  className?: string;
  'aria-labelledby'?: string;
}

/**
 * Radio group drawn as one row of segments, for two to four short choices. The real radio covers
 * its segment (transparent), so clicks, focus and the keyboard are those of a radio group.
 */
export function SegmentedField({
  id,
  options,
  value,
  onValueChange,
  name,
  disabled,
  className,
  ...aria
}: SegmentedFieldProps) {
  return (
    <RadioGroup
      name={name}
      value={value}
      onValueChange={onValueChange}
      disabled={disabled}
      className={cn('border-input flex w-full gap-0 rounded-md border', className)}
      {...aria}
    >
      {options.map((option) => (
        <div
          key={option.value}
          className="has-data-checked:bg-primary has-data-checked:text-primary-foreground has-focus-visible:outline-ring relative flex min-h-11 min-w-0 flex-1 items-center justify-center border-l px-1 py-2 text-center text-sm first:rounded-l-[calc(var(--radius-md)-1px)] first:border-l-0 last:rounded-r-[calc(var(--radius-md)-1px)] has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-data-checked:font-semibold"
        >
          <RadioGroupItem
            id={`${id}-${option.value}`}
            value={option.value}
            aria-label={option.name}
            aria-labelledby={option.name ? undefined : `${id}-${option.value}-text`}
            className="absolute inset-0 aspect-auto size-full opacity-0 after:hidden"
          />
          <span
            id={`${id}-${option.value}-text`}
            lang={option.lang}
            aria-hidden={option.name ? true : undefined}
            className="pointer-events-none flex items-center gap-2"
          >
            {option.label}
          </span>
        </div>
      ))}
    </RadioGroup>
  );
}
