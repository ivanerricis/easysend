import type { ReactNode } from 'react';
import { useIsMobile } from '@/hooks/use-mobile';

/**
 * Main action of a page. From `md` up it stays in the flow, as wide as its panel; on phones it is fixed above the bottom navigation (or at the bottom edge on
 * the public pages). `tall` when it also holds a line of text: `index.css` reserves the room.
 */
export function ActionBar({ tall, children }: { tall?: boolean; children: ReactNode }) {
  if (!useIsMobile()) {
    return (
      <div className="space-y-3 [&_[data-slot=button]]:h-13 [&_[data-slot=button]]:w-full [&_[data-slot=button]]:text-base [&_[data-slot=button]]:font-semibold">
        {children}
      </div>
    );
  }
  return (
    <div
      data-action-bar={tall ? 'tall' : ''}
      className="bg-background fixed inset-x-0 bottom-(--bottom-nav) z-20 space-y-2 border-t px-4 pt-3 pb-[calc(0.75rem+var(--action-safe))] [&_[data-slot=button]]:h-12 [&_[data-slot=button]]:w-full"
    >
      {children}
    </div>
  );
}
