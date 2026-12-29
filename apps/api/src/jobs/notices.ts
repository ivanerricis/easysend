import { and, eq, gt, isNull, lte } from 'drizzle-orm';
import type { AppContext } from '../context.js';
import { transfers, users } from '../db/schema/index.js';
import { reserveBytes, spaceProbeDir } from '../storage/disk.js';

const GIB = 1024 ** 3;

/** The owner hears about an unused transfer this long before it expires. */
export const EXPIRY_NOTICE_SECONDS = 86_400;

/** Space is low under a tenth of the disk, but never earlier than this on a large one. */
const LOW_SPACE_MAX_BYTES = 25 * GIB;
/** The next alert needs the space to grow this much above the threshold first. */
const REARM_FACTOR = 1.5;

/**
 * Emails the owners of sent transfers that expire within a day and that nobody downloaded. Each is
 * claimed on `expiry_notified_at` before the send; a failed send releases it for the next run, and
 * a new expiry (`transfers.update`) clears it. Returns how many emails were sent.
 */
export async function sendExpiryNotices(ctx: AppContext, now: number): Promise<number> {
  const due = and(
    eq(transfers.status, 'active'),
    eq(transfers.source, 'sent'),
    eq(transfers.downloadCount, 0),
    isNull(transfers.expiryNotifiedAt),
    gt(transfers.expiresAt, now),
    lte(transfers.expiresAt, now + EXPIRY_NOTICE_SECONDS),
  );
  const rows = ctx.db
    .select({
      id: transfers.id,
      title: transfers.title,
      expiresAt: transfers.expiresAt,
      email: users.email,
      locale: users.locale,
    })
    .from(transfers)
    .innerJoin(users, eq(users.id, transfers.ownerId))
    .where(and(due, eq(users.disabled, false)))
    .all();
  if (rows.length === 0) return 0;

  return ctx.mailer.batch(async (mailer) => {
    let sent = 0;
    for (const { id, title, expiresAt, email, locale } of rows) {
      // Downloaded, revoked or extended while the previous emails were sent: nothing to say.
      const claimed = ctx.db
        .update(transfers)
        .set({ expiryNotifiedAt: now })
        .where(and(eq(transfers.id, id), eq(transfers.expiresAt, expiresAt), due))
        .run().changes;
      if (claimed === 0) continue;
      if (await mailer.sendExpiring({ to: email, locale, transferId: id, title, expiresAt })) {
        sent += 1;
      } else {
        ctx.db
          .update(transfers)
          .set({ expiryNotifiedAt: null })
          .where(and(eq(transfers.id, id), eq(transfers.expiryNotifiedAt, now)))
          .run();
      }
    }
    return sent;
  });
}

/**
 * Emails the active admins once when the space for uploads runs low; `disk_alert` remembers it, so
 * a restart does not repeat the email. The alert is ready again after the space has grown well
 * above the threshold. Returns whether an alert was sent.
 */
export async function checkDiskSpace(ctx: AppContext, now: number): Promise<boolean> {
  if (ctx.settings.get('setup_completed') !== true) return false;
  const { freeBytes, totalBytes } = await ctx.diskSpace(spaceProbeDir(ctx));
  const availableBytes = Math.max(0, freeBytes - reserveBytes(ctx));
  const threshold = Math.min(totalBytes / 10, LOW_SPACE_MAX_BYTES);

  if (ctx.settings.get('disk_alert')) {
    if (availableBytes > threshold * REARM_FACTOR) ctx.settings.delete('disk_alert');
    return false;
  }
  if (availableBytes >= threshold) return false;

  const admins = ctx.db
    .select({ email: users.email, locale: users.locale })
    .from(users)
    .where(and(eq(users.role, 'admin'), eq(users.disabled, false)))
    .all();
  const sent = await ctx.mailer.batch(async (mailer) => {
    let count = 0;
    for (const { email, locale } of admins) {
      if (await mailer.sendLowSpace({ to: email, locale, availableBytes, totalBytes })) count += 1;
    }
    return count;
  });
  // Nobody was reached: the next run tries again.
  if (sent === 0) return false;
  ctx.settings.set('disk_alert', { sentAt: now });
  return true;
}
