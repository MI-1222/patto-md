import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fetchDocuments, fetchTagCounts } from '../client';

describe('APIクライアント(src/lib/api/client.ts)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('fetchTagCounts', () => {
    const okResponse = {
      items: [
        { tag: '議事録', count: 8 },
        { tag: 'rust', count: 4 },
      ],
      basis: 'all',
    };

    it('範囲の指定をクエリへ付け、件数の一覧と Cache-Control を返す。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers({ 'Cache-Control': 'public, max-age=30' }),
          json: async () => okResponse,
        } as unknown as Response),
      );

      const result = await fetchTagCounts({
        folder: 'study-memo',
        descendants: true,
        q: 'ru',
        limit: 100,
        baseUrl: 'http://localhost:8787',
      });

      const [url, options] = vi.mocked(globalThis.fetch).mock.calls[0];
      const requestedUrl = new URL(url as string);
      expect(requestedUrl.pathname).toBe('/api/tags');
      expect(requestedUrl.searchParams.get('folder')).toBe('study-memo');
      expect(requestedUrl.searchParams.get('descendants')).toBe('true');
      expect(requestedUrl.searchParams.get('q')).toBe('ru');
      expect(requestedUrl.searchParams.get('limit')).toBe('100');
      expect(options).toEqual({ method: 'GET', credentials: 'include' });
      expect(result.data).toEqual(okResponse);
      expect(result.cacheControl).toBe('public, max-age=30');
    });

    it('範囲を指定しない公開一覧の件数は、credentials を付けずに取得する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ items: [], basis: 'recent' }),
        } as unknown as Response),
      );

      await fetchTagCounts({ baseUrl: 'http://localhost:8787' });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/tags',
        { method: 'GET' },
      );
    });

    it('mine: true の件数は、mine=true と credentials: include を付けて取得する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => okResponse,
        } as unknown as Response),
      );

      await fetchTagCounts({ mine: true, baseUrl: 'http://localhost:8787' });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/tags?mine=true',
        { method: 'GET', credentials: 'include' },
      );
    });

    it('APIがエラーを返した場合、本文のメッセージを持つ `ApiError` を送出する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          headers: new Headers(),
          json: async () => ({ error: { message: 'ログインが必要です。' } }),
        } as unknown as Response),
      );

      await expect(
        fetchTagCounts({ mine: true, baseUrl: 'http://localhost:8787' }),
      ).rejects.toMatchObject({
        name: 'ApiError',
        status: 401,
        message: 'ログインが必要です。',
      });
    });

    it('本文が読めないエラー応答では、既定のメッセージを持つ `ApiError` を送出する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
          headers: new Headers(),
          json: async () => {
            throw new Error('invalid json');
          },
        } as unknown as Response),
      );

      await expect(
        fetchTagCounts({ baseUrl: 'http://localhost:8787' }),
      ).rejects.toMatchObject({
        status: 500,
        message: 'タグの件数の取得に失敗しました。',
      });
    });

    it('ネットワーク障害時は、ステータス 0 の `ApiError` を送出する。', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

      await expect(
        fetchTagCounts({ baseUrl: 'http://localhost:8787' }),
      ).rejects.toMatchObject({ status: 0 });
    });
  });

  describe('fetchDocuments', () => {
    it('正常時にドキュメント一覧とキャッシュ制御ヘッダーを取得する。', async () => {
      const mockListResponse = {
        items: [
          {
            id: 'valid-slug-12',
            title: '一覧テスト',
            description: '抜粋テキスト',
            expiresAt: null,
            createdAt: '2026-10-30T00:00:00.000Z',
            attachmentCount: 2,
          },
        ],
        page: 1,
        limit: 12,
        hasNext: false,
      };

      const mockHeaders = new Headers();
      mockHeaders.set('Cache-Control', 'public, max-age=10');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: mockHeaders,
          json: async () => mockListResponse,
        } as unknown as Response),
      );

      const result = await fetchDocuments({
        page: 2,
        limit: 10,
        ids: ['valid-slug-12'],
        baseUrl: 'http://localhost:8787',
      });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/documents?page=2&limit=10&ids=valid-slug-12',
        { method: 'GET' },
      );
      expect(result.data).toEqual(mockListResponse);
      expect(result.cacheControl).toBe('public, max-age=10');
    });

    it('ids が API の上限を超える場合は先頭から上限件数だけを送る。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            items: [],
            page: 1,
            limit: 12,
            hasNext: false,
          }),
        } as unknown as Response),
      );

      const ids = Array.from(
        { length: 101 },
        (_, index) => `doc${String(index).padStart(9, '0')}`,
      );

      await fetchDocuments({ ids, baseUrl: 'http://localhost:8787' });

      const requestedUrl = new URL(
        vi.mocked(globalThis.fetch).mock.calls[0][0] as string,
      );
      expect(requestedUrl.searchParams.get('ids')?.split(',')).toEqual(
        ids.slice(0, 100),
      );
    });

    it('ids の重複は上限の件数に含めずに除いて送る。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({
            items: [],
            page: 1,
            limit: 12,
            hasNext: false,
          }),
        } as unknown as Response),
      );

      const ids = Array.from(
        { length: 100 },
        (_, index) => `doc${String(index).padStart(9, '0')}`,
      );

      await fetchDocuments({
        ids: [ids[0], ...ids],
        baseUrl: 'http://localhost:8787',
      });

      const requestedUrl = new URL(
        vi.mocked(globalThis.fetch).mock.calls[0][0] as string,
      );
      expect(requestedUrl.searchParams.get('ids')?.split(',')).toEqual(ids);
    });

    it('mine: true 指定時にクエリパラメータと credentials: include を付与してリクエストする。', async () => {
      const mockListResponse = {
        items: [],
        page: 1,
        limit: 12,
        hasNext: false,
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => mockListResponse,
        } as unknown as Response),
      );

      await fetchDocuments({
        mine: true,
        baseUrl: 'http://localhost:8787',
      });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/documents?mine=true',
        { method: 'GET', credentials: 'include' },
      );
    });

    it('tag、folder、descendants を指定するとクエリへ付け、フォルダの指定では credentials: include を付与する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ items: [], page: 1, limit: 12, hasNext: false }),
        } as unknown as Response),
      );

      await fetchDocuments({
        folder: 'study-memo',
        descendants: true,
        tag: '(rust | wasm) -tokio',
        baseUrl: 'http://localhost:8787',
      });

      const [url, options] = vi.mocked(globalThis.fetch).mock.calls[0];
      const requestedUrl = new URL(url as string);
      expect(requestedUrl.searchParams.get('folder')).toBe('study-memo');
      expect(requestedUrl.searchParams.get('descendants')).toBe('true');
      expect(requestedUrl.searchParams.get('tag')).toBe('(rust | wasm) -tokio');
      expect(options).toEqual({ method: 'GET', credentials: 'include' });
    });

    it('mine とタグの式を同時に指定すると、AND の絞り込みとしてクエリへ付ける。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ items: [], page: 1, limit: 12, hasNext: false }),
        } as unknown as Response),
      );

      await fetchDocuments({
        mine: true,
        tag: 'rust 議事録',
        baseUrl: 'http://localhost:8787',
      });

      const requestedUrl = new URL(
        vi.mocked(globalThis.fetch).mock.calls[0][0] as string,
      );
      expect(requestedUrl.searchParams.get('mine')).toBe('true');
      expect(requestedUrl.searchParams.get('tag')).toBe('rust 議事録');
    });

    it('mine と expiry を指定すると、expiry をクエリへ付ける。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ items: [], page: 1, limit: 12, hasNext: false }),
        } as unknown as Response),
      );

      await fetchDocuments({
        mine: true,
        expiry: 'grace',
        baseUrl: 'http://localhost:8787',
      });

      const requestedUrl = new URL(
        vi.mocked(globalThis.fetch).mock.calls[0][0] as string,
      );
      expect(requestedUrl.searchParams.get('expiry')).toBe('grace');
    });

    it('mine でない expiry は、API が受け付けないため、クエリへ付けない。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ items: [], page: 1, limit: 12, hasNext: false }),
        } as unknown as Response),
      );

      await fetchDocuments({
        expiry: 'grace',
        baseUrl: 'http://localhost:8787',
      });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/documents',
        { method: 'GET' },
      );
    });

    it('folder を指定しない descendants は、クエリへ付けず、credentials も付与しない。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ items: [], page: 1, limit: 12, hasNext: false }),
        } as unknown as Response),
      );

      await fetchDocuments({
        descendants: true,
        baseUrl: 'http://localhost:8787',
      });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/documents',
        { method: 'GET' },
      );
    });

    it('前後が空白だけのタグの式と、descendants: false は、クエリへ付けない。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ items: [], page: 1, limit: 12, hasNext: false }),
        } as unknown as Response),
      );

      await fetchDocuments({
        tag: '   ',
        folder: 'study-memo',
        descendants: false,
        baseUrl: 'http://localhost:8787',
      });

      const requestedUrl = new URL(
        vi.mocked(globalThis.fetch).mock.calls[0][0] as string,
      );
      expect(requestedUrl.searchParams.has('tag')).toBe(false);
      expect(requestedUrl.searchParams.has('descendants')).toBe(false);
    });

    describe('題名の検索語 q', () => {
      const okResponse = () =>
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ items: [], page: 1, limit: 12, hasNext: false }),
        } as unknown as Response);

      it('folder と一緒なら、前後の空白を除いてクエリへ付ける。', async () => {
        vi.stubGlobal('fetch', okResponse());
        await fetchDocuments({
          folder: 'study-memo',
          q: '  設計 メモ ',
          baseUrl: 'http://localhost:8787',
        });
        const requestedUrl = new URL(
          vi.mocked(globalThis.fetch).mock.calls[0][0] as string,
        );
        expect(requestedUrl.searchParams.get('q')).toBe('設計 メモ');
      });

      it('mine と一緒でも付ける。', async () => {
        vi.stubGlobal('fetch', okResponse());
        await fetchDocuments({
          mine: true,
          q: 'rust',
          baseUrl: 'http://localhost:8787',
        });
        const requestedUrl = new URL(
          vi.mocked(globalThis.fetch).mock.calls[0][0] as string,
        );
        expect(requestedUrl.searchParams.get('q')).toBe('rust');
      });

      it('folder も mine も無いときと、空白だけのときは、付けない。', async () => {
        vi.stubGlobal('fetch', okResponse());
        await fetchDocuments({ q: 'rust', baseUrl: 'http://localhost:8787' });
        await fetchDocuments({
          folder: 'study-memo',
          q: '   ',
          baseUrl: 'http://localhost:8787',
        });
        for (const call of vi.mocked(globalThis.fetch).mock.calls) {
          expect(new URL(call[0] as string).searchParams.has('q')).toBe(false);
        }
      });
    });

    it('APIエラー時に適切な `ApiError` を送出する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
          headers: new Headers(),
          json: async () => ({
            error: { message: '一覧取得エラー。' },
          }),
        } as unknown as Response),
      );

      await expect(fetchDocuments()).rejects.toThrow('一覧取得エラー。');
    });
  });
});
