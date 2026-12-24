import { describe, expect, it } from 'vitest';
import { createQueryClient, invalidateTransferData, queryKeys } from './query';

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
