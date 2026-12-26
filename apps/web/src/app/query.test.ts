import { describe, expect, it } from 'vitest';
import { clearUserData, createQueryClient, invalidateTransferData, queryKeys } from './query';

describe('invalidateTransferData', () => {
  it('refreshes the user and the admin views of a transfer, and nothing else', () => {
    const client = createQueryClient();
    const stale = [
      queryKeys.transfers.list({ page: 1 }),
      queryKeys.me,
      queryKeys.admin.transfers({ page: 1 }),
      queryKeys.admin.users({ page: 1 }),
      queryKeys.admin.storage,
    ];
    const kept = [queryKeys.session, queryKeys.requests.list(), queryKeys.admin.settings];
    for (const key of [...stale, ...kept]) client.setQueryData(key, {});

    invalidateTransferData(client);

    for (const key of stale) expect(client.getQueryState(key)?.isInvalidated, key[0]).toBe(true);
    for (const key of kept) expect(client.getQueryState(key)?.isInvalidated, key[0]).toBe(false);
  });
});

describe('clearUserData', () => {
  it('drops what belongs to the user and keeps the public pages', () => {
    const client = createQueryClient();
    const dropped = [queryKeys.me, queryKeys.transfers.list(), queryKeys.admin.users()];
    const kept = [
      queryKeys.publicSettings,
      queryKeys.download('token'),
      queryKeys.submitRequest('token'),
    ];
    for (const key of [queryKeys.session, ...dropped, ...kept]) client.setQueryData(key, {});

    clearUserData(client);

    expect(client.getQueryData(queryKeys.session)).toBeNull();
    for (const key of dropped) expect(client.getQueryData(key), key[0]).toBeUndefined();
    for (const key of kept) expect(client.getQueryData(key), key[0]).toBeDefined();
  });
});
