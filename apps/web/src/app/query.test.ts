import { QueryObserver, focusManager } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/client';
import {
  clearUserData,
  createQueryClient,
  invalidateTransferData,
  loadFailed,
  queryKeys,
} from './query';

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

describe('coming back to the page', () => {
  it('reads old data again', async () => {
    const client = createQueryClient();
    client.mount();
    const queryKey = queryKeys.transfers.list();
    client.setQueryData(queryKey, 'old', { updatedAt: Date.now() - 60_000 });
    const observer = new QueryObserver(client, {
      queryKey,
      queryFn: () => Promise.resolve('new'),
      refetchOnMount: false,
    });
    const stop = observer.subscribe(() => undefined);
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.waitFor(() => expect(client.getQueryData(queryKey)).toBe('new'));
    stop();
    client.unmount();
    focusManager.setFocused(undefined);
  });

  it('keeps the page when the network is not back yet, not when the item is gone', () => {
    const offline = new ApiError({ status: 0, code: 'SERVICE_UNAVAILABLE', message: '' });
    const gone = new ApiError({ status: 404, code: 'TRANSFER_NOT_FOUND', message: '' });
    expect(loadFailed({ isError: true, data: {}, error: offline })).toBe(false);
    expect(loadFailed({ isError: true, data: {}, error: gone })).toBe(true);
    expect(loadFailed({ isError: true, data: undefined, error: offline })).toBe(true);
    expect(loadFailed({ isError: false, data: {}, error: null })).toBe(false);
  });
});
