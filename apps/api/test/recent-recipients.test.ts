import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { MAX_RECENT_RECIPIENTS } from '@easysend/shared';
import { recentRecipients, transfers, users } from '../src/db/schema/index.js';
import type { TestApp, TestClient } from './helpers.js';
import {
  createDraft,
  createUploadApp,
  settle,
  uploadBytes,
  userWithClient,
} from './upload-helpers.js';

async function send(t: TestApp, client: TestClient, recipients: string[]): Promise<string> {
  const draft = await createDraft(client, { mode: 'email', recipients });
  await uploadBytes(t, client, { transferId: draft.id, data: randomBytes(100) });
  await settle(t);
  expect((await client.post(`/api/transfers/${draft.id}/finalize`)).status).toBe(200);
  return draft.id;
}

const suggested = async (client: TestClient) =>
  ((await client.get('/api/me/recipients')).body as { items: string[] }).items;

describe('recent recipients', () => {
  it('remembers the addresses of sent transfers, most recent first, for that user only', async () => {
    const t = await createUploadApp();
    const { client } = await userWithClient(t);
    const other = await userWithClient(t);
    await createDraft(client, { mode: 'email', recipients: ['never-sent@example.com'] });
    expect(await suggested(client)).toEqual([]);

    await send(t, client, ['Bob@Example.com', 'anna@example.com']);
    t.clock.advance(60);
    await send(t, client, ['carla@example.com', 'bob@example.com']);

    expect(await suggested(client)).toEqual([
      'bob@example.com',
      'carla@example.com',
      'anna@example.com',
    ]);
    expect(await suggested(other.client)).toEqual([]);
  });

  it('outlives the transfer, and goes away with the user', async () => {
    const t = await createUploadApp();
    const { client, user } = await userWithClient(t);
    const id = await send(t, client, ['anna@example.com']);
    t.db.db.delete(transfers).where(eq(transfers.id, id)).run();
    expect(await suggested(client)).toEqual(['anna@example.com']);
    t.db.db.delete(users).where(eq(users.id, user.id)).run();
    expect(t.db.db.select().from(recentRecipients).all()).toEqual([]);
  });

  it('forgets one address, only from the own list', async () => {
    const t = await createUploadApp();
    const { client } = await userWithClient(t);
    const other = await userWithClient(t);
    await send(t, client, ['anna@example.com', 'bob@example.com']);
    await send(t, other.client, ['anna@example.com']);
    const forget = () =>
      client.post('/api/me/recipients/forget', { body: { email: 'Anna@Example.com' } });
    expect((await forget()).status).toBe(204);
    expect((await forget()).status).toBe(204);
    expect(await suggested(client)).toEqual(['bob@example.com']);
    expect(await suggested(other.client)).toEqual(['anna@example.com']);
  });

  it('keeps the most recent addresses only', async () => {
    const t = await createUploadApp();
    const { client, user } = await userWithClient(t);
    t.db.db
      .insert(recentRecipients)
      .values(
        Array.from({ length: MAX_RECENT_RECIPIENTS }, (_, i) => ({
          userId: user.id,
          email: `old${i}@example.com`,
          lastUsedAt: i,
        })),
      )
      .run();
    await send(t, client, ['new@example.com']);
    const items = await suggested(client);
    expect(items).toHaveLength(MAX_RECENT_RECIPIENTS);
    expect(items[0]).toBe('new@example.com');
    expect(items).not.toContain('old0@example.com');
    expect(t.db.db.select().from(recentRecipients).all()).toHaveLength(MAX_RECENT_RECIPIENTS);
  });
});
