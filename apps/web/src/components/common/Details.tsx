import { useSidePanel } from '@/hooks/use-mobile';
import type { ReactNode } from 'react';

/**
 * Two columns of a detail page from `xl` up: the content on the left, the panel with the link and
 * the facts on the right. Below `xl` one column with the panel first, which is also its reading order.
 */
export function DetailColumns({ panel, children }: { panel: ReactNode; children: ReactNode }) {
  const side = useSidePanel();
  const aside = (
    <div
      key="panel"
      className="min-w-0 space-y-8 md:rounded-lg md:border md:p-6 xl:sticky xl:top-8"
    >
      {panel}
    </div>
  );
  const main = (
    <div key="main" className="min-w-0 space-y-8">
      {children}
    </div>
  );
  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_23.75rem] xl:items-start xl:gap-10">
      {side ? [main, aside] : [aside, main]}
    </div>
  );
}

/** List of facts: label and value on one line, two columns of label above value on phones. */
export function Facts({ children }: { children: ReactNode }) {
  return <dl className="max-md:grid max-md:grid-cols-2 max-md:gap-x-5">{children}</dl>;
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 border-b py-3 md:flex md:justify-between md:gap-4 md:py-2.5 md:text-[0.9375rem]">
      <dt className="text-muted-foreground max-md:text-sm md:shrink-0">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere] md:text-right">{children}</dd>
    </div>
  );
}

export function DetailSection({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: string;
  /** Short text at the end of the heading line, e.g. a total. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {aside ? <p className="text-muted-foreground text-sm tabular-nums">{aside}</p> : null}
      </div>
      {children}
    </section>
  );
}
