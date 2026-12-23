import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchCurrentUserShared,
  fetchDocumentOwnershipShared,
} from '../sharedSessionRequests';

const fetchCurrentUser = vi.fn();
const fetchDocumentOwnership = vi.fn();

vi.mock('../client', () => ({
  fetchCurrentUser: (...args: unknown[]) => fetchCurrentUser(...args),
  fetchDocumentOwnership: (...args: unknown[]) =>
    fetchDocumentOwnership(...args),
}));

/** 呼び出し側から結果を決められる Promise。 */
function createDeferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

describe('island 間で共有する権限の確認(sharedSessionRequests.ts)', () => {
  beforeEach(() => {
    fetchCurrentUser.mockReset();
    fetchDocumentOwnership.mockReset();
  });

  it('同時に呼ばれたログイン状態の取得は、1 回の要求にまとめ、同じ結果を返す。', async () => {
    const deferred = createDeferred<{ id: string } | null>();
    fetchCurrentUser.mockReturnValue(deferred.promise);

    const first = fetchCurrentUserShared();
    const second = fetchCurrentUserShared();
    deferred.resolve({ id: 'user-1' });

    expect(await first).toEqual({ id: 'user-1' });
    expect(await second).toEqual({ id: 'user-1' });
    expect(fetchCurrentUser).toHaveBeenCalledTimes(1);
  });

  it('接続先の違うログイン状態の取得は、別の要求にする。', async () => {
    fetchCurrentUser.mockResolvedValue(null);

    await Promise.all([
      fetchCurrentUserShared('http://a.test'),
      fetchCurrentUserShared('http://b.test'),
    ]);

    expect(fetchCurrentUser.mock.calls).toEqual([
      ['http://a.test'],
      ['http://b.test'],
    ]);
  });

  it('要求が終わった後の呼び出しは、結果を再利用せず、新しく要求する。', async () => {
    fetchCurrentUser.mockResolvedValueOnce(null).mockResolvedValueOnce({
      id: 'user-1',
    });

    expect(await fetchCurrentUserShared()).toBeNull();
    expect(await fetchCurrentUserShared()).toEqual({ id: 'user-1' });
    expect(fetchCurrentUser).toHaveBeenCalledTimes(2);
  });

  it('失敗は、同時に待っていた呼び出しの全員に返し、残さない。', async () => {
    const deferred = createDeferred<boolean>();
    fetchDocumentOwnership.mockReturnValueOnce(deferred.promise);
    fetchDocumentOwnership.mockResolvedValueOnce(true);

    const first = fetchDocumentOwnershipShared('doc123456789');
    const second = fetchDocumentOwnershipShared('doc123456789');
    const failures = Promise.allSettled([first, second]);
    deferred.reject(new Error('照会に失敗'));

    const results = await failures;
    expect(results.map((result) => result.status)).toEqual([
      'rejected',
      'rejected',
    ]);
    for (const result of results) {
      expect(result).toMatchObject({
        reason: expect.objectContaining({ message: '照会に失敗' }),
      });
    }
    expect(await fetchDocumentOwnershipShared('doc123456789')).toBe(true);
    expect(fetchDocumentOwnership).toHaveBeenCalledTimes(2);
  });

  it('ログイン状態の取得の失敗は、全員に返し、残さない。', async () => {
    const deferred = createDeferred<null>();
    fetchCurrentUser.mockReturnValueOnce(deferred.promise);
    fetchCurrentUser.mockResolvedValueOnce(null);

    const results = Promise.allSettled([
      fetchCurrentUserShared(),
      fetchCurrentUserShared(),
    ]);
    deferred.reject(new Error('取得に失敗'));

    expect((await results).map((result) => result.status)).toEqual([
      'rejected',
      'rejected',
    ]);
    expect(await fetchCurrentUserShared()).toBeNull();
    expect(fetchCurrentUser).toHaveBeenCalledTimes(2);
  });

  it('同じ文書の所有者の照会は、同時に呼ばれたら 1 回の要求にまとめる。', async () => {
    const deferred = createDeferred<boolean>();
    fetchDocumentOwnership.mockReturnValue(deferred.promise);

    const first = fetchDocumentOwnershipShared('doc123456789');
    const second = fetchDocumentOwnershipShared('doc123456789');
    deferred.resolve(true);

    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(fetchDocumentOwnership).toHaveBeenCalledTimes(1);
  });

  it('所有者の照会は、文書ごとに別の要求にする。', async () => {
    fetchDocumentOwnership.mockResolvedValue(false);

    await Promise.all([
      fetchDocumentOwnershipShared('doc123456789'),
      fetchDocumentOwnershipShared('doc987654321'),
    ]);

    expect(fetchDocumentOwnership).toHaveBeenCalledTimes(2);
    expect(fetchDocumentOwnership).toHaveBeenCalledWith('doc123456789');
    expect(fetchDocumentOwnership).toHaveBeenCalledWith('doc987654321');
  });
});
