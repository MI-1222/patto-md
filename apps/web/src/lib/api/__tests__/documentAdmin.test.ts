import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../client';
import {
  deleteDocument,
  organizeDocument,
  renewDocument,
} from '../documentAdmin';
import { installFetchMock, jsonResponse } from '../../../test-utils/fetch';

const BASE = 'https://api.example.test';

describe('文書の管理の API クライアント(`documentAdmin`)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = installFetchMock();
  });

  /** 直前の要求の URL、メソッド、ヘッダー、本文を返す。 */
  function lastCall() {
    const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
    return {
      url,
      init,
      headers: (init.headers ?? {}) as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    };
  }

  describe('整理(`organizeDocument`)', () => {
    it('PATCH で、移動先とタグを送り、認証情報を含める。', async () => {
      const response = {
        id: 'doc123456789',
        folderId: 'f1',
        tags: ['設計'],
        updatedAt: '2026-12-15T00:00:00.000Z',
      };
      fetchMock.mockResolvedValue(jsonResponse(response));

      const result = await organizeDocument(
        'doc123456789',
        { folderId: 'f1', tags: ['設計'] },
        'pt_edt_token',
        BASE,
      );

      const call = lastCall();
      expect(result).toEqual(response);
      expect(call.url).toBe(`${BASE}/api/documents/doc123456789/organize`);
      expect(call.init.method).toBe('PATCH');
      expect(call.init.credentials).toBe('include');
      expect(call.headers.Authorization).toBe('Bearer pt_edt_token');
      expect(call.headers['Content-Type']).toBe('application/json');
      expect(call.body).toEqual({ folderId: 'f1', tags: ['設計'] });
    });

    it('トークンが無いときは Authorization を付けず、Cookie の認可に任せる。', async () => {
      fetchMock.mockResolvedValue(jsonResponse({}));

      await organizeDocument('doc123456789', { folderId: null }, null, BASE);

      const call = lastCall();
      expect('Authorization' in call.headers).toBe(false);
      expect(call.body).toEqual({ folderId: null });
    });

    it('失敗したら、API の理由を持つ ApiError にする。', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(
          { error: { message: 'タグの種類の上限を超えます。' } },
          409,
        ),
      );

      await expect(
        organizeDocument('doc123456789', { tags: ['a'] }, null, BASE),
      ).rejects.toMatchObject({
        name: 'ApiError',
        message: 'タグの種類の上限を超えます。',
        status: 409,
      });
    });

    it('失敗の詳細と、やり直せるまでの秒数を ApiError に持たせる。', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse(
          { error: { message: '回数の上限です。', details: { limit: 3 } } },
          429,
          { 'Retry-After': '30' },
        ),
      );

      await expect(
        organizeDocument('doc123456789', { tags: ['a'] }, null, BASE),
      ).rejects.toMatchObject({
        status: 429,
        details: { limit: 3 },
        retryAfterSeconds: 30,
      });
    });

    it('本文を解釈できない失敗は、既定の文言にする。', async () => {
      fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));

      await expect(
        organizeDocument('doc123456789', { tags: [] }, null, BASE),
      ).rejects.toMatchObject({
        message: '文書の整理に失敗しました。',
        status: 500,
      });
    });

    it('接続に失敗したら、状態 0 の ApiError にする。', async () => {
      fetchMock.mockRejectedValue(new Error('offline'));

      const error = await organizeDocument(
        'doc123456789',
        { tags: [] },
        null,
        BASE,
      ).catch((caught) => caught);

      expect(error).toBeInstanceOf(ApiError);
      expect(error.status).toBe(0);
      expect(error.message).toBe(
        '文書の整理APIへの接続に失敗しました: offline',
      );
    });
  });

  describe('再公開(`renewDocument`)', () => {
    it('POST で、有効期限を送る。', async () => {
      const response = {
        id: 'doc123456789',
        url: '/p/doc123456789',
        expiresAt: '2026-12-22T00:00:00.000Z',
        updatedAt: '2026-12-15T00:00:00.000Z',
      };
      fetchMock.mockResolvedValue(jsonResponse(response));

      const result = await renewDocument(
        'doc123456789',
        '7days',
        'pt_edt_x',
        BASE,
      );

      const call = lastCall();
      expect(result).toEqual(response);
      expect(call.url).toBe(`${BASE}/api/documents/doc123456789/renew`);
      expect(call.init.method).toBe('POST');
      expect(call.body).toEqual({ expiration: '7days' });
      expect(call.headers.Authorization).toBe('Bearer pt_edt_x');
    });

    it('失敗したら、API の理由を持つ ApiError にする。', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ error: { message: '実体が見つかりません。' } }, 410),
      );

      await expect(
        renewDocument('doc123456789', '1day', null, BASE),
      ).rejects.toMatchObject({
        message: '実体が見つかりません。',
        status: 410,
      });
    });
  });

  describe('削除(`deleteDocument`)', () => {
    it('DELETE で、本文を送らずに削除する。', async () => {
      fetchMock.mockResolvedValue(
        jsonResponse({ success: true, id: 'doc123456789' }),
      );

      const result = await deleteDocument('doc123456789', 'pt_edt_x', BASE);

      const call = lastCall();
      expect(result).toEqual({ success: true, id: 'doc123456789' });
      expect(call.url).toBe(`${BASE}/api/documents/doc123456789`);
      expect(call.init.method).toBe('DELETE');
      expect(call.init.body).toBeUndefined();
      expect('Content-Type' in call.headers).toBe(false);
      expect(call.init.credentials).toBe('include');
    });

    it('失敗したら、既定の文言か API の理由で ApiError にする。', async () => {
      fetchMock.mockResolvedValue(jsonResponse({}, 403));

      await expect(
        deleteDocument('doc123456789', null, BASE),
      ).rejects.toMatchObject({
        message: '文書の削除に失敗しました。',
        status: 403,
      });
    });
  });

  describe('回数の上限(429)', () => {
    it('`Retry-After` の秒数を、ApiError の `retryAfterSeconds` に載せる。', async () => {
      fetchMock.mockResolvedValue(
        new Response(
          JSON.stringify({ error: { message: '上限を超えました。' } }),
          {
            status: 429,
            headers: {
              'Content-Type': 'application/json',
              'Retry-After': '42',
            },
          },
        ),
      );

      await expect(
        renewDocument('doc123456789', '7days', null, BASE),
      ).rejects.toMatchObject({
        status: 429,
        message: '上限を超えました。',
        retryAfterSeconds: 42,
      });
    });

    it('`Retry-After` が無いか、秒数でないときは、`retryAfterSeconds` を持たない。', async () => {
      fetchMock.mockResolvedValueOnce(jsonResponse({}, 429));
      const without = await deleteDocument('doc123456789', null, BASE).catch(
        (caught: unknown) => caught,
      );
      fetchMock.mockResolvedValueOnce(
        new Response('{}', {
          status: 429,
          headers: { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' },
        }),
      );
      const withDate = await deleteDocument('doc123456789', null, BASE).catch(
        (caught: unknown) => caught,
      );

      expect((without as ApiError).retryAfterSeconds).toBeUndefined();
      expect((withDate as ApiError).retryAfterSeconds).toBeUndefined();
    });
  });

  it('成功の応答が JSON でないときは、解釈できなかった旨の ApiError にする。', async () => {
    fetchMock.mockResolvedValue(new Response('<html>', { status: 200 }));

    const error = await organizeDocument(
      'doc123456789',
      { tags: [] },
      null,
      BASE,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toContain('応答を解釈できませんでした');
  });
});
