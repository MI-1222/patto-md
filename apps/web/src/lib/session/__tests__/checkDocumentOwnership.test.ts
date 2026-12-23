import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import { checkDocumentOwnership } from '../checkDocumentOwnership';

const fetchDocumentOwnership = vi.fn();

vi.mock('../../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../api/client')>()),
  fetchDocumentOwnership: (...args: unknown[]) =>
    fetchDocumentOwnership(...args),
}));

const DOC_ID = 'AbCdEfGhIjKl';

describe('所有者の照会の分類 (`checkDocumentOwnership`)', () => {
  beforeEach(() => {
    fetchDocumentOwnership.mockReset();
  });

  it('照会の答えを、所有者とそれ以外にする。', async () => {
    fetchDocumentOwnership.mockResolvedValueOnce(true);
    expect(await checkDocumentOwnership(DOC_ID, 'http://api.test')).toEqual({
      status: 'owner',
    });
    expect(fetchDocumentOwnership).toHaveBeenCalledWith(
      DOC_ID,
      'http://api.test',
    );

    fetchDocumentOwnership.mockResolvedValueOnce(false);
    expect(await checkDocumentOwnership(DOC_ID)).toEqual({
      status: 'notOwner',
    });
  });

  it.each([401, 403, 404])(
    'ステータス %i は、所有者でないとする。',
    async (status) => {
      fetchDocumentOwnership.mockRejectedValue(new ApiError('失敗', status));

      expect(await checkDocumentOwnership(DOC_ID)).toEqual({
        status: 'notOwner',
      });
    },
  );

  it.each([
    ['通信の失敗', new ApiError('失敗', 0)],
    ['レート制限', new ApiError('失敗', 429)],
    ['サーバーの障害', new ApiError('失敗', 503)],
    ['想定外の例外', new TypeError('失敗')],
  ])('%sは、確認の失敗とする。', async (_label, error) => {
    fetchDocumentOwnership.mockRejectedValue(error);

    const result = await checkDocumentOwnership(DOC_ID);

    expect(result.status).toBe('failed');
    // 呼び出し側がログに出すため、元の例外をそのまま渡す。
    expect(result.status === 'failed' && result.error).toBe(error);
  });
});
