import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchFolder,
  verifyFolderPasscode,
  ApiError,
  ProtectedFolderError,
} from '../client';

describe('APIクライアント(src/lib/api/client.ts)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('fetchFolder', () => {
    const detail = {
      id: 'f1',
      slug: 'study-memo',
      title: '勉強会メモ',
      ancestors: [],
      children: [],
    };

    it('slug をエンコードして取得し、認証情報を含めて送る。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers({ 'Cache-Control': 'public, max-age=10' }),
          json: async () => detail,
        } as unknown as Response),
      );

      const result = await fetchFolder({
        slug: 'a b/c',
        baseUrl: 'http://localhost:8787',
      });

      const [url, options] = vi.mocked(globalThis.fetch).mock.calls[0];
      expect(url).toBe('http://localhost:8787/api/folders/a%20b%2Fc');
      expect((options as RequestInit).credentials).toBe('include');
      expect(result.data).toEqual(detail);
      expect(result.cacheControl).toBe('public, max-age=10');
    });

    it('サーバー側の描画では、渡された Cookie とカスタムの fetch を使う。', async () => {
      const customFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => detail,
      } as unknown as Response);

      await fetchFolder({
        slug: 'study-memo',
        baseUrl: 'http://api.internal',
        customFetch: customFetch as unknown as typeof fetch,
        cookie: 'folder_view=abc',
      });

      const [, options] = customFetch.mock.calls[0];
      expect((options as RequestInit).headers).toEqual({
        Cookie: 'folder_view=abc',
      });
    });

    it('保護のフォルダで認証が無いときは、フォルダの情報を持つ ProtectedFolderError を投げる。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          headers: new Headers(),
          json: async () => ({
            error: { message: 'このフォルダはパスコードで保護されています。' },
            folder: {
              id: 'f1',
              slug: 'secret',
              title: '内輪',
              isProtected: true,
            },
          }),
        } as unknown as Response),
      );

      const error = await fetchFolder({
        slug: 'secret',
        baseUrl: 'http://localhost:8787',
      }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ProtectedFolderError);
      expect((error as ProtectedFolderError).status).toBe(401);
      expect((error as ProtectedFolderError).folder.title).toBe('内輪');
    });

    it('フォルダの情報が無い 401 は、通常の ApiError にする。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          headers: new Headers(),
          json: async () => ({ error: { message: '認証が必要です。' } }),
        } as unknown as Response),
      );

      const error = await fetchFolder({
        slug: 'secret',
        baseUrl: 'http://localhost:8787',
      }).catch((caught: unknown) => caught);

      expect(error).not.toBeInstanceOf(ProtectedFolderError);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(401);
    });

    it('404 は、通常の ApiError にする。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 404,
          headers: new Headers(),
          json: async () => ({ error: { message: '見つかりません。' } }),
        } as unknown as Response),
      );

      const error = await fetchFolder({
        slug: 'none',
        baseUrl: 'http://localhost:8787',
      }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ApiError);
      expect(error).not.toBeInstanceOf(ProtectedFolderError);
      expect((error as ApiError).status).toBe(404);
      expect((error as ApiError).message).toBe('見つかりません。');
    });

    it('本文が読めない失敗は、既定のメッセージにする。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
          headers: new Headers(),
          json: async () => {
            throw new Error('不正な本文');
          },
        } as unknown as Response),
      );

      await expect(
        fetchFolder({ slug: 'a', baseUrl: 'http://localhost:8787' }),
      ).rejects.toMatchObject({
        status: 500,
        message: 'フォルダの取得に失敗しました。',
      });
    });

    it('接続に失敗したときは、ステータス 0 の ApiError にする。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new Error('network down')),
      );

      await expect(
        fetchFolder({ slug: 'a', baseUrl: 'http://localhost:8787' }),
      ).rejects.toMatchObject({ status: 0 });
    });
  });

  describe('verifyFolderPasscode', () => {
    it('パスコードを送り、認証情報を含めて照合する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ success: true, token: 't' }),
        } as unknown as Response),
      );

      const result = await verifyFolderPasscode(
        'secret',
        'pass',
        'http://localhost:8787',
      );

      const [url, options] = vi.mocked(globalThis.fetch).mock.calls[0];
      expect(url).toBe(
        'http://localhost:8787/api/folders/secret/verify-passcode',
      );
      expect((options as RequestInit).method).toBe('POST');
      expect((options as RequestInit).credentials).toBe('include');
      expect(JSON.parse((options as RequestInit).body as string)).toEqual({
        passcode: 'pass',
      });
      expect(result.success).toBe(true);
    });

    it('一致しないときは、ステータスとメッセージを持つ ApiError にする。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          json: async () => ({
            error: { message: 'パスコードが一致しません。' },
          }),
        } as unknown as Response),
      );

      await expect(
        verifyFolderPasscode('secret', 'x', 'http://localhost:8787'),
      ).rejects.toMatchObject({
        status: 401,
        message: 'パスコードが一致しません。',
      });
    });

    it('接続に失敗したときは、ステータス 0 の ApiError にする。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new Error('network down')),
      );

      await expect(
        verifyFolderPasscode('secret', 'x', 'http://localhost:8787'),
      ).rejects.toMatchObject({ status: 0 });
    });
  });
});
