import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchDocument,
  verifyPasscode,
  claimDocument,
  fetchDocumentOwnership,
  reportDocument,
  ApiError,
  ProtectedDocumentError,
} from '../client';

describe('APIクライアント(src/lib/api/client.ts)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('fetchDocument', () => {
    it('正常時にドキュメント取得APIへGETリクエストを送信し、データとCache-Controlを取得する。', async () => {
      const mockDocument = {
        id: 'AbCdEf123456',
        title: '閲覧テスト文書',
        content: '# 見出し\n本文',
        status: 'published',
        expiresAt: '2026-11-01T00:00:00.000Z',
        createdAt: '2026-10-30T00:00:00.000Z',
        updatedAt: '2026-10-30T00:00:00.000Z',
        attachments: [],
      };

      const mockHeaders = new Headers();
      mockHeaders.set('cache-control', 'public, max-age=60, s-maxage=300');

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: mockHeaders,
          json: async () => mockDocument,
        } as unknown as Response),
      );

      const result = await fetchDocument(
        'AbCdEf123456',
        'http://localhost:8787',
      );

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/documents/AbCdEf123456',
        expect.objectContaining({
          method: 'GET',
        }),
      );
      expect(result.document).toEqual(mockDocument);
      expect(result.cacheControl).toBe('public, max-age=60, s-maxage=300');
    });

    it('`metaOnly` を指定した場合だけ、メタデータだけを求めるクエリを付けて送信する。', async () => {
      const okResponse = {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({ id: 'AbCdEf123456' }),
      } as unknown as Response;
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse));

      await fetchDocument('AbCdEf123456', 'http://localhost:8787');
      await fetchDocument('AbCdEf123456', 'http://localhost:8787', fetch, {
        metaOnly: true,
      });

      const urls = vi.mocked(globalThis.fetch).mock.calls.map(([url]) => url);
      expect(urls).toEqual([
        'http://localhost:8787/api/documents/AbCdEf123456',
        'http://localhost:8787/api/documents/AbCdEf123456?view=meta',
      ]);
    });

    it('`omitCredentials` を指定した場合だけ、資格情報を送らない設定でGETリクエストを送信する。', async () => {
      const okResponse = {
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({ id: 'AbCdEf123456' }),
      } as unknown as Response;
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okResponse));

      await fetchDocument('AbCdEf123456', 'http://localhost:8787', undefined, {
        token: 'pt_edt_x',
        omitCredentials: true,
      });
      await fetchDocument('AbCdEf123456', 'http://localhost:8787', undefined, {
        token: 'pt_edt_x',
      });

      const calls = vi.mocked(globalThis.fetch).mock.calls;
      expect((calls[0][1] as RequestInit).credentials).toBe('omit');
      expect(calls[1][1]).not.toHaveProperty('credentials');
    });

    it('`includeCredentials` を指定した場合、別のオリジンの API へセッションの Cookie を送る設定でGETリクエストを送信する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => ({ id: 'AbCdEf123456' }),
        } as unknown as Response),
      );

      await fetchDocument('AbCdEf123456', 'http://localhost:8787', undefined, {
        includeCredentials: true,
      });

      const init = vi.mocked(globalThis.fetch).mock.calls[0][1] as RequestInit;
      expect(init.credentials).toBe('include');
      expect(init.headers).not.toHaveProperty('Authorization');
    });

    it('存在しないまたは期限切れドキュメントの場合に404のApiErrorをthrowする。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 404,
          headers: new Headers(),
          json: async () => ({
            error: {
              message: 'ドキュメントが見つかりません。',
            },
          }),
        } as unknown as Response),
      );

      await expect(
        fetchDocument('NotExist1234', 'http://localhost:8787'),
      ).rejects.toThrow('ドキュメントが見つかりません。');
    });

    it.each([404, 500])(
      'API が %i を返した場合、同じ status の ApiError を投げる。',
      async (status) => {
        const customFetch = vi.fn().mockResolvedValue({
          ok: false,
          status,
          headers: new Headers(),
          json: async () => ({ error: { message: 'エラー' } }),
        } as unknown as Response);

        const error = await fetchDocument(
          'NotExist1234',
          'http://localhost:8787',
          customFetch,
        ).catch((caught: unknown) => caught);

        expect(error).toBeInstanceOf(ApiError);
        expect((error as ApiError).status).toBe(status);
      },
    );

    it('API への接続に失敗した場合、status が 0 の ApiError を投げる。', async () => {
      const customFetch = vi
        .fn()
        .mockRejectedValue(new TypeError('fetch failed'));

      const error = await fetchDocument(
        'NotExist1234',
        'http://localhost:8787',
        customFetch,
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(0);
    });

    it('`Cookie` オプションが指定された場合、リクエストヘッダーに `Cookie` を付与して送信する。', async () => {
      const mockDocument = {
        id: 'AbCdEf123456',
        title: 'テスト',
        content: '本文',
        visibility: 'protected',
        status: 'published',
        expiresAt: null,
        createdAt: '2026-10-30T00:00:00.000Z',
        updatedAt: '2026-10-30T00:00:00.000Z',
        attachments: [],
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => mockDocument,
        } as unknown as Response),
      );

      await fetchDocument('AbCdEf123456', 'http://localhost:8787', fetch, {
        cookie: 'patto_doc_auth_AbCdEf123456=dummy.jwt.token',
      });

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/documents/AbCdEf123456',
        expect.objectContaining({
          method: 'GET',
          headers: {
            Cookie: 'patto_doc_auth_AbCdEf123456=dummy.jwt.token',
          },
        }),
      );
    });

    it('パスコード保護中で本文が伏せられた 401 は、既定では成功にせず、保護情報を持つ ProtectedDocumentError を送出する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          headers: new Headers(),
          json: async () => ({
            error: {
              message: 'このドキュメントはパスコードで保護されています。',
            },
            document: { id: 'ProtDoc12345', content: '', isProtected: true },
          }),
        } as unknown as Response),
      );

      const error = await fetchDocument(
        'ProtDoc12345',
        'http://localhost:8787',
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ProtectedDocumentError);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ProtectedDocumentError).status).toBe(401);
      expect((error as ProtectedDocumentError).document.isProtected).toBe(true);
    });

    it('`allowMasked` を指定した場合は、パスコード保護中で本文が伏せられた 401 を、例外にならず保護情報として返却する。', async () => {
      const protectedDoc = {
        id: 'ProtDoc12345',
        title: '保護された文書',
        content: '',
        visibility: 'protected',
        isProtected: true,
        status: 'published',
        expiresAt: null,
        createdAt: '2026-10-30T00:00:00.000Z',
        updatedAt: '2026-10-30T00:00:00.000Z',
        attachments: [],
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          headers: new Headers(),
          json: async () => ({
            error: {
              message: 'このドキュメントはパスコードで保護されています。',
            },
            document: protectedDoc,
          }),
        } as unknown as Response),
      );

      const result = await fetchDocument(
        'ProtDoc12345',
        'http://localhost:8787',
        undefined,
        { allowMasked: true },
      );

      expect(result.document).toEqual(protectedDoc);
      expect(result.document.isProtected).toBe(true);
      expect(result.cacheControl).toBe('private, no-cache, no-store');
    });
  });

  describe('`fetchDocument` のフォルダの保護', () => {
    /** パスコード保護のフォルダが原因の 401 の応答。`folder` は `document` と並ぶ。 */
    const folderProtectedResponse = {
      ok: false,
      status: 401,
      headers: new Headers(),
      json: async () => ({
        error: {
          message:
            'このドキュメントはパスコードで保護されたフォルダにあります。',
        },
        document: {
          id: 'FolderDoc123',
          title: '',
          content: '',
          visibility: 'public',
          isProtected: true,
          status: 'published',
          expiresAt: null,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          attachments: [],
        },
        folder: { id: 'folder-1', slug: 'secret', title: '秘密の場所' },
      }),
    } as unknown as Response;

    it('`allowMasked` を指定すると、原因のフォルダを `protectedFolder` として返却する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(folderProtectedResponse),
      );

      const result = await fetchDocument(
        'FolderDoc123',
        'http://localhost:8787',
        undefined,
        { allowMasked: true },
      );

      expect(result.document.isProtected).toBe(true);
      expect(result.protectedFolder).toEqual({
        id: 'folder-1',
        slug: 'secret',
        title: '秘密の場所',
      });
    });

    it('文書自身の保護が原因の 401 は、`protectedFolder` を持たない。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          headers: new Headers(),
          json: async () => ({
            error: {
              message: 'このドキュメントはパスコードで保護されています。',
            },
            document: { id: 'ProtDoc12345', content: '', isProtected: true },
          }),
        } as unknown as Response),
      );

      const result = await fetchDocument(
        'ProtDoc12345',
        'http://localhost:8787',
        undefined,
        { allowMasked: true },
      );

      expect(result.protectedFolder).toBeUndefined();
    });

    it('`allowMasked` を指定しない場合の `ProtectedDocumentError` も、原因のフォルダを持つ。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(folderProtectedResponse),
      );

      const error = await fetchDocument(
        'FolderDoc123',
        'http://localhost:8787',
      ).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ProtectedDocumentError);
      expect((error as ProtectedDocumentError).folder?.slug).toBe('secret');
    });
  });

  describe('`verifyPasscode`', () => {
    it('正常時にパスコード照合APIへ `POST` し、トークンレスポンスを取得する。', async () => {
      const mockResponse = {
        success: true,
        token: 'sample.jwt.token',
        expiresAt: '2026-11-01T00:00:00.000Z',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => mockResponse,
        } as unknown as Response),
      );

      const result = await verifyPasscode(
        'ProtDoc12345',
        'secret-pass',
        'http://localhost:8787',
      );

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/documents/ProtDoc12345/verify-passcode',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: 'secret-pass' }),
        }),
      );
      expect(result).toEqual(mockResponse);
    });

    it('パスコード不一致時に 401 の `ApiError` を throw する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          headers: new Headers(),
          json: async () => ({
            error: { message: 'パスコードが一致しません。' },
          }),
        } as unknown as Response),
      );

      await expect(
        verifyPasscode('ProtDoc12345', 'wrong-pass', 'http://localhost:8787'),
      ).rejects.toThrow('パスコードが一致しません。');
    });
  });

  describe('claimDocument', () => {
    it('正常時に所有権移譲APIへPOSTリクエストを送信し、レスポンスを取得する。', async () => {
      const mockResponse = {
        success: true,
        id: 'valid-slug-12',
        ownerUserId: 'gh-12345',
        ownerProvider: 'github',
        updatedAt: '2026-10-31T00:00:00.000Z',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => mockResponse,
        } as unknown as Response),
      );

      const result = await claimDocument(
        'valid-slug-12',
        'pt_edt_testtoken12345',
        'http://localhost:8787',
      );

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/documents/valid-slug-12/claim',
        expect.objectContaining({
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ editToken: 'pt_edt_testtoken12345' }),
        }),
      );
      expect(result).toEqual(mockResponse);
    });

    it('所有権移譲APIエラー時に `ApiError` を送出する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 409,
          json: async () => ({
            error: {
              message:
                'このドキュメントは既に別のアカウントに所有されています。',
            },
          }),
        } as unknown as Response),
      );

      await expect(
        claimDocument(
          'valid-slug-12',
          'pt_edt_testtoken12345',
          'http://localhost:8787',
        ),
      ).rejects.toThrow(
        'このドキュメントは既に別のアカウントに所有されています。',
      );
    });
  });

  describe('fetchDocumentOwnership', () => {
    it('所有者の照会 API へ Cookie 付きで GET し、結果の真偽値を返す。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ isOwner: true }),
        } as unknown as Response),
      );

      const isOwner = await fetchDocumentOwnership(
        'AbCdEf123456',
        'http://localhost:8787',
      );

      expect(isOwner).toBe(true);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/documents/AbCdEf123456/ownership',
        { method: 'GET', credentials: 'include' },
      );
    });

    it('所有者でない場合は false を返す。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ isOwner: false }),
        } as unknown as Response),
      );

      expect(
        await fetchDocumentOwnership('AbCdEf123456', 'http://localhost:8787'),
      ).toBe(false);
    });

    it('エラー応答と通信の失敗では、所有者でないとは扱わず ApiError を送出する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
          json: async () => ({ error: { message: '障害です。' } }),
        } as unknown as Response),
      );
      await expect(
        fetchDocumentOwnership('AbCdEf123456', 'http://localhost:8787'),
      ).rejects.toMatchObject({
        name: 'ApiError',
        status: 500,
        message: '障害です。',
      });

      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
      );
      await expect(
        fetchDocumentOwnership('AbCdEf123456', 'http://localhost:8787'),
      ).rejects.toMatchObject({ name: 'ApiError', status: 0 });
    });

    it('応答が契約の形でない場合は、ApiError を送出する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ isOwner: 'yes' }),
        } as unknown as Response),
      );

      await expect(
        fetchDocumentOwnership('AbCdEf123456', 'http://localhost:8787'),
      ).rejects.toBeInstanceOf(ApiError);
    });
  });

  describe('reportDocument', () => {
    it('正常時に通報APIへPOSTリクエストを送信し、結果を取得する。', async () => {
      const mockResponse = {
        success: true,
        message: '通報を受け付けました。',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => mockResponse,
        } as unknown as Response),
      );

      const result = await reportDocument(
        'AbCdEf123456',
        {
          reason: 'phishing',
          details: '不審なリンクが含まれています。',
        },
        'dummy-turnstile-token',
        'http://localhost:8787',
      );

      expect(result).toEqual(mockResponse);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/documents/AbCdEf123456/report',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-turnstile-token': 'dummy-turnstile-token',
          },
          body: JSON.stringify({
            reason: 'phishing',
            details: '不審なリンクが含まれています。',
          }),
        },
      );
    });

    it('APIエラー時に適切なエラーメッセージを含む ApiError を投げる。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 400,
          json: async () => ({
            error: { message: '入力内容に誤りがあります。' },
          }),
        } as unknown as Response),
      );

      await expect(
        reportDocument(
          'AbCdEf123456',
          { reason: 'spam' },
          'dummy-token',
          'http://localhost:8787',
        ),
      ).rejects.toThrow('入力内容に誤りがあります。');
    });
  });
});
