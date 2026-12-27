import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';

interface ListRowProps {
  title: ReactNode;
  /** Page opened by the row; the link is the title, stretched over the text of the row. */
  to?: string;
  /** Secondary line: sender, mode, size... */
  detail?: ReactNode;
  /** Last line: status, expiry, counters. */
  status?: ReactNode;
  /** Buttons at the end of the row (44 px each), outside the link. */
  actions?: ReactNode;
  /** Rows that need no attention any more (expired, revoked). */
  muted?: boolean;
}

/** Row of a list on phones: no box, a line below, the actions at the end. */
export function ListRow({ title, to, detail, status, actions, muted }: ListRowProps) {
  return (
    <li className="flex items-center gap-1 border-b">
      <div className="relative min-w-0 flex-1 space-y-1 py-3.5">
        {to ? (
          <Link
            to={to}
            className={cn(
              'block text-base leading-snug font-semibold break-words after:absolute after:inset-0',
              muted && 'text-muted-foreground',
            )}
          >
            {title}
          </Link>
        ) : (
          <p className="text-base leading-snug font-semibold break-words">{title}</p>
        )}
        {detail ? <div className="text-muted-foreground text-sm">{detail}</div> : null}
        {status ? (
          <div className={cn('text-sm', muted && 'text-muted-foreground')}>{status}</div>
        ) : null}
      </div>
      {actions ? <div className="-mr-3 flex shrink-0 items-center">{actions}</div> : null}
    </li>
  );
}
