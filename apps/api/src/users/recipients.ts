import { and, desc, eq, notInArray } from 'drizzle-orm';
import { MAX_RECENT_RECIPIENTS } from '@easysend/shared';
import type { Db } from '../db/client.js';
import { recentRecipients, transferRecipients } from '../db/schema/index.js';

/** The database or a transaction. */
type Writer = Pick<Db, 'select' | 'insert' | 'delete'>;

/** Most recent first. */
export function listRecentRecipients(db: Writer, userId: string): string[] {
  return db
    .select({ email: recentRecipients.email })
    .from(recentRecipients)
    .where(eq(recentRecipients.userId, userId))
    .orderBy(desc(recentRecipients.lastUsedAt), recentRecipients.email)
    .limit(MAX_RECENT_RECIPIENTS)
    .all()
    .map((row) => row.email);
}

/** Called when a transfer is sent: the oldest addresses over the cap are forgotten. */
export function rememberRecipients(
  db: Writer,
  transfer: { id: string; ownerId: string },
  now: number,
): void {
  const sent = db
    .select({ email: transferRecipients.email })
    .from(transferRecipients)
    .where(eq(transferRecipients.transferId, transfer.id))
    .all();
  if (sent.length === 0) return;
  db.insert(recentRecipients)
    .values(sent.map(({ email }) => ({ userId: transfer.ownerId, email, lastUsedAt: now })))
    .onConflictDoUpdate({
      target: [recentRecipients.userId, recentRecipients.email],
      set: { lastUsedAt: now },
    })
    .run();
  db.delete(recentRecipients)
    .where(
      and(
        eq(recentRecipients.userId, transfer.ownerId),
        notInArray(recentRecipients.email, listRecentRecipients(db, transfer.ownerId)),
      ),
    )
    .run();
}

export function forgetRecipient(db: Writer, userId: string, email: string): void {
  db.delete(recentRecipients)
    .where(and(eq(recentRecipients.userId, userId), eq(recentRecipients.email, email)))
    .run();
}
