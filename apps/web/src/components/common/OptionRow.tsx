import { ChevronDown, type LucideIcon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';

interface OptionRowProps {
  icon: LucideIcon;
  label: string;
  /** Current value, shown while the row is closed. */
  value: string;
  /** A field inside is not valid: the row opens and stays open. */
  invalid?: boolean;
  children: ReactNode;
}

/** Optional setting in one line; the row opens its fields below. */
export function OptionRow({ icon: Icon, label, value, invalid = false, children }: OptionRowProps) {
  const [open, setOpen] = useState(false);
  // The error summary links to the field, so it has to be on the page.
  if (invalid && !open) setOpen(true);
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="group/option border-b">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="flex min-h-13 w-full items-center gap-3 py-2 text-left text-base md:text-[0.9375rem]"
        >
          <Icon aria-hidden="true" className="size-5 shrink-0" />
          <span className="min-w-0 flex-1">{label}</span>
          <span className="text-muted-foreground max-w-[45%] truncate text-sm">
            {open ? '' : value}
          </span>
          <ChevronDown
            aria-hidden="true"
            className="text-muted-foreground size-4.5 shrink-0 transition-transform group-data-[state=open]/option:rotate-180 motion-reduce:transition-none"
          />
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="space-y-4 pt-1 pb-5">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
