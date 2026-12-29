import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { NEVER_EXPIRES_AT } from '@easysend/shared';
import { transfers, users } from '../src/db/schema/index.js';
import { checkDiskSpace, sendExpiryNotices } from '../src/jobs/notices.js';
import { runCleanup } from '../src/jobs/cleanup.js';
import { createCleanupApp, insertTransfer } from './cleanup-fixtures.js';
import { createTestApp, type TestApp } from './helpers.js';
import { loginAs } from './session-helpers.js';

const HOUR = 3600;
const DAY = 86_400;
const GIB = 1024 ** 3;
const nowOf = (t: TestApp) => Math.floor(t.clock() / 1000);
const run = (t: TestApp) => sendExpiryNotices(t.ctx, nowOf(t));

describe('expiry notices', () => {
  async function setup() {
    const t = await createCleanupApp();
    const owner = await t.createUser({ email: 'owner@example.com' });
    t.db.db.update(users).set({ locale: 'en' }).where(eq(users.id, owner.id)).run();
    const add = (expiresIn: number, values: Partial<typeof transfers.$inferInsert> = {}) => {
      const id = insertTransfer(t, { ownerId: owner.id, status: 'active', expiresIn });
      t.db.db
        .update(transfers)
        .set({ title: 'Holiday', ...values })
        .where(eq(transfers.id, id))
        .run();
      return id;
    };
    return { t, owner, add };
  }

  it('tells the owner once, in their language, during the last day', async () => {
    const { t, add } = await setup();
    const id = add(DAY + HOUR);
    expect(await run(t)).toBe(0);

    t.clock.advance(2 * HOUR);
    expect((await runCleanup(t.ctx)).expiryNotices).toBe(1);
    const mail = t.mailbox.last('owner@example.com')!;
    expect(mail.subject).toBe('EasySend: "Holiday" expires soon');
    expect(mail.text).toContain(`/transfers/${id}`);
    expect((await runCleanup(t.ctx)).expiryNotices).toBe(0);
    expect(t.mailbox.sent).toHaveLength(1);
  });

  it('skips what was downloaded, received, revoked, never expires or belongs to a disabled user', async () => {
    const { t, owner, add } = await setup();
    add(HOUR, { downloadCount: 1 });
    add(HOUR, { source: 'received' });
    add(HOUR, { status: 'revoked' });
    add(HOUR, { status: 'uploading' });
    add(HOUR, { expiresAt: NEVER_EXPIRES_AT });
    expect(await run(t)).toBe(0);
    add(HOUR);
    t.db.db.update(users).set({ disabled: true }).where(eq(users.id, owner.id)).run();
    expect(await run(t)).toBe(0);
  });

  it('tries again after a failed send and after a new expiry', async () => {
    const { t, owner, add } = await setup();
    const id = add(HOUR);
    t.mailbox.failWith = new Error('down');
    expect(await run(t)).toBe(0);
    t.mailbox.failWith = undefined;
    expect(await run(t)).toBe(1);

    const client = loginAs(t, owner);
    const res = await client.patch(`/api/transfers/${id}`, { body: { expiresIn: '3d' } });
    expect(res.status).toBe(200);
    expect(await run(t)).toBe(0);
    t.clock.advance(3 * DAY - HOUR);
    expect(await run(t)).toBe(1);
  });
});

describe('low disk space', () => {
  async function setup(totalBytes = 100 * GIB) {
    const disk = { totalBytes, freeBytes: totalBytes };
    const t = await createTestApp({ deps: { diskSpace: () => Promise.resolve({ ...disk }) } });
    t.ctx.settings.set('general', { defaultLocale: 'it', diskReserveMb: 1024, chunkSizeMb: 25 });
    await t.createUser({ email: 'boss@example.com', role: 'admin' });
    await t.createUser({ email: 'user@example.com' });
    const check = (freeGib: number) => {
      disk.freeBytes = freeGib * GIB;
      return checkDiskSpace(t.ctx, nowOf(t));
    };
    return { t, check };
  }

  it('tells the admins once and again only after the space came back', async () => {
    const { t, check } = await setup();
    expect(await check(12)).toBe(false); // 11 GiB usable of 100
    expect(await check(10)).toBe(true); // 9 GiB usable
    expect(t.mailbox.sent.map((mail) => mail.to)).toEqual(['boss@example.com']);
    expect(t.mailbox.sent[0]!.text).toContain('9 GiB');
    expect(t.mailbox.sent[0]!.text).toContain('/admin/storage');

    expect(await check(5)).toBe(false);
    expect(await check(14)).toBe(false); // above the threshold, not enough to be ready again
    expect(await check(5)).toBe(false);
    expect(await check(40)).toBe(false);
    expect(await check(5)).toBe(true);
    expect(t.mailbox.sent).toHaveLength(2);
  });

  it('warns later on a large disk, retries a failed email and waits for the setup', async () => {
    const { t, check } = await setup(4000 * GIB);
    expect(await check(200)).toBe(false);
    t.mailbox.failWith = new Error('down');
    expect(await check(20)).toBe(false);
    t.mailbox.failWith = undefined;
    t.ctx.settings.set('setup_completed', false);
    expect(await check(20)).toBe(false);
    t.ctx.settings.set('setup_completed', true);
    expect(await check(20)).toBe(true);
  });
});
