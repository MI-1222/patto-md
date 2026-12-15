import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../client';
import {
  fetchRevision,
  fetchRevisionList,
  updateRevisionSettings,
} from '../revisions';

const BASE = 'https://api.example.test';

/** JSON の応答を作る。 */
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

const ITEM = {
  revisionNumber: 2,
  title: '題名',
  createdAt: '2026-12-15T00:00:00.000Z',
  createdByKind: 'user',
  createdVia: 'api',
};

describe('履歴の API クライアント(`revisions`)', () => {
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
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

  describe('一覧の取得(`fetchRevisionList`)', () => {
    it('GET で、認証情報を含めて取得し、一覧と設定を返す。', async () => {
      fetchMock.mockResolvedValue(json({ enabled: true, items: [ITEM] }));

      const result = await fetchRevisionList('doc123456789', BASE);

      const call = lastCall();
      expect(call.url).toBe(`${BASE}/api/documents/doc123456789/revisions`);
      expect(call.init.method).toBe('GET');
      expect(call.init.credentials).toBe('include');
      expect(call.headers.Authorization).toBeUndefined();
      expect(result).toEqual({ enabled: true, items: [ITEM] });
    });

    it('応答の形式が不正な場合は、ApiError(502) の送出に成功。', async () => {
      fetchMock.mockResolvedValue(json({ items: [] }));

      await expect(
        fetchRevisionList('doc123456789', BASE),
      ).rejects.toMatchObject({ status: 502 });
    });

    it('API が失敗した場合は、API の理由を持つ ApiError の送出に成功。', async () => {
      fetchMock.mockResolvedValue(
        json({ error: { message: 'ドキュメントが見つかりません。' } }, 404),
      );

      await expect(
        fetchRevisionList('doc123456789', BASE),
      ).rejects.toMatchObject({
        status: 404,
        message: 'ドキュメントが見つかりません。',
      });
    });

    it('接続に失敗した場合は、ステータス 0 の ApiError の送出に成功。', async () => {
      fetchMock.mockRejectedValue(new TypeError('network'));

      const error = await fetchRevisionList('doc123456789', BASE).catch(
        (caught: unknown) => caught,
      );

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(0);
    });
  });

  describe('本文の取得(`fetchRevision`)', () => {
    it('版の番号を含む URL への GET と、本文の返却に成功。', async () => {
      fetchMock.mockResolvedValue(json({ ...ITEM, content: '# 本文' }));

      const result = await fetchRevision('doc123456789', 2, BASE);

      expect(lastCall().url).toBe(
        `${BASE}/api/documents/doc123456789/revisions/2`,
      );
      expect(result.content).toBe('# 本文');
    });

    it('本文の無い応答は、ApiError(502) の送出に成功。', async () => {
      fetchMock.mockResolvedValue(json(ITEM));

      await expect(
        fetchRevision('doc123456789', 2, BASE),
      ).rejects.toMatchObject({ status: 502 });
    });

    it('版が無い場合は、ステータス 404 の ApiError の送出に成功。', async () => {
      fetchMock.mockResolvedValue(
        json({ error: { message: 'リビジョンが見つかりません。' } }, 404),
      );

      await expect(
        fetchRevision('doc123456789', 9, BASE),
      ).rejects.toMatchObject({ status: 404 });
    });
  });

  describe('設定の変更(`updateRevisionSettings`)', () => {
    it('PATCH で、設定を送り、トークンを Authorization に付ける。', async () => {
      fetchMock.mockResolvedValue(json({ enabled: false, deletedCount: 3 }));

      const result = await updateRevisionSettings(
        'doc123456789',
        false,
        'pt_edt_token',
        BASE,
      );

      const call = lastCall();
      expect(call.url).toBe(`${BASE}/api/documents/doc123456789/revisions`);
      expect(call.init.method).toBe('PATCH');
      expect(call.init.credentials).toBe('include');
      expect(call.headers.Authorization).toBe('Bearer pt_edt_token');
      expect(call.body).toEqual({ enabled: false });
      expect(result).toEqual({ enabled: false, deletedCount: 3 });
    });

    it('トークンを持たない場合は、Authorization を付けずに送る。', async () => {
      fetchMock.mockResolvedValue(json({ enabled: true, deletedCount: 0 }));

      await updateRevisionSettings('doc123456789', true, null, BASE);

      expect(lastCall().headers.Authorization).toBeUndefined();
    });

    it('権限が無い場合は、ステータス 403 の ApiError の送出に成功。', async () => {
      fetchMock.mockResolvedValue(
        json({ error: { message: '権限がありません。' } }, 403),
      );

      await expect(
        updateRevisionSettings('doc123456789', true, 'pt_edt_token', BASE),
      ).rejects.toMatchObject({ status: 403, message: '権限がありません。' });
    });
  });
});
