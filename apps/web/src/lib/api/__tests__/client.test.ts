import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  parseRetryAfterSeconds,
  getApiBaseUrl,
  requestUploadSign,
  uploadToR2,
  commitDocument,
  fetchDocument,
  fetchDocuments,
  fetchTagCounts,
  fetchFolder,
  verifyFolderPasscode,
  verifyPasscode,
  claimDocument,
  fetchCurrentUser,
  fetchSiteConfig,
  fetchDocumentOwnership,
  updateDocument,
  reportDocument,
  logout,
  fetchUserTokens,
  createUserToken,
  deleteUserToken,
  ApiError,
  ProtectedDocumentError,
  ProtectedFolderError,
} from '../client';
import type {
  DocumentCommitRequest,
  DocumentCommitResponse,
  UploadSignFileItem,
  UploadSignResponse,
} from '@patto-md/shared';

describe('APIクライアント(src/lib/api/client.ts)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('getApiBaseUrl', () => {
    it('デフォルトのAPIベースURL(http://localhost:8787)を返却する。', () => {
      const url = getApiBaseUrl();
      expect(url).toBe('http://localhost:8787');
    });

    it('カスタムURLが注入されている場合はそれを優先する。', () => {
      (
        globalThis as unknown as { __PATTO_API_URL__?: string }
      ).__PATTO_API_URL__ = 'https://api.example.com/';
      expect(getApiBaseUrl()).toBe('https://api.example.com');
      delete (globalThis as unknown as { __PATTO_API_URL__?: string })
        .__PATTO_API_URL__;
    });
  });

  describe('requestUploadSign', () => {
    it('正常時に署名発行APIへPOSTリクエストを送信し、レスポンスを取得する。', async () => {
      const mockResponse: UploadSignResponse = {
        files: [
          {
            fileId: 'mock-uuid-1',
            fileName: 'test.png',
            r2Key: 'temp/uploads/mock-uuid-1/test.png',
            uploadUrl: 'https://r2.example.com/put-url',
          },
        ],
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => mockResponse,
        } as Response),
      );

      const items: UploadSignFileItem[] = [
        { name: 'test.png', size: 1024, type: 'image/png' },
      ];

      const result = await requestUploadSign(items, 'http://localhost:8787');

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/upload/sign',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ files: items }),
          // 別のオリジンの API へも、登録の要求と同じくセッションの Cookie を送る。
          credentials: 'include',
        }),
      );
      expect(result).toEqual(mockResponse);
    });

    it('Turnstile トークンが渡された場合、署名APIのリクエストヘッダーに付与して送信する。', async () => {
      const mockResponse: UploadSignResponse = {
        files: [
          {
            fileId: 'mock-uuid-1',
            fileName: 'test.png',
            r2Key: 'temp/uploads/mock-uuid-1/test.png',
            uploadUrl: 'https://r2.example.com/put-url',
          },
        ],
      };

      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockResponse,
      } as Response);
      vi.stubGlobal('fetch', fetchMock);

      const items: UploadSignFileItem[] = [
        { name: 'test.png', size: 1024, type: 'image/png' },
      ];

      const result = await requestUploadSign(
        items,
        'http://localhost:8787',
        'dummy-turnstile-token',
      );

      expect(fetchMock).toHaveBeenCalledWith(
        'http://localhost:8787/api/upload/sign',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-turnstile-token': 'dummy-turnstile-token',
          },
          body: JSON.stringify({ files: items }),
          credentials: 'include',
        },
      );
      expect(result).toEqual(mockResponse);
    });

    it('APIエラー時に適切なエラーメッセージを持ったApiErrorをthrowする。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 400,
          json: async () => ({
            error: {
              message: 'ファイルメタデータの検証に失敗しました。',
            },
          }),
        } as Response),
      );

      const items: UploadSignFileItem[] = [
        { name: 'test.png', size: 1024, type: 'image/png' },
      ];

      await expect(
        requestUploadSign(items, 'http://localhost:8787'),
      ).rejects.toThrow('ファイルメタデータの検証に失敗しました。');
    });

    it('有効期限プリセットが指定された場合、リクエストボディに含めて送信する。', async () => {
      const mockResponse: UploadSignResponse = {
        files: [
          {
            fileId: 'mock-uuid-1',
            fileName: 'test.png',
            r2Key: 'exp-1d/uploads/mock-uuid-1/test.png',
            uploadUrl: 'https://r2.example.com/put-url',
          },
        ],
      };

      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockResponse,
      } as Response);
      vi.stubGlobal('fetch', fetchMock);

      const items: UploadSignFileItem[] = [
        { name: 'test.png', size: 1024, type: 'image/png' },
      ];

      const result = await requestUploadSign(
        items,
        'http://localhost:8787',
        undefined,
        '1day',
      );

      expect(fetchMock).toHaveBeenCalledWith(
        'http://localhost:8787/api/upload/sign',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            files: items,
            expiration: '1day',
          }),
          credentials: 'include',
        },
      );
      expect(result).toEqual(mockResponse);
    });

    it('更新する文書を指定すると、文書の ID を本体に、トークンを Authorization に付けて送信する。', async () => {
      const fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ files: [] }),
      } as unknown as Response);
      vi.stubGlobal('fetch', fetchMock);

      const items: UploadSignFileItem[] = [
        { name: 'content.md', size: 1, type: 'text/markdown' },
      ];

      await requestUploadSign(
        items,
        'http://localhost:8787',
        'turnstile',
        'never',
        {
          documentId: 'AbCdEf123456',
          token: `pt_edt_${'a'.repeat(43)}`,
        },
      );

      expect(fetchMock).toHaveBeenCalledWith(
        'http://localhost:8787/api/upload/sign',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-turnstile-token': 'turnstile',
            Authorization: `Bearer pt_edt_${'a'.repeat(43)}`,
          },
          body: JSON.stringify({
            files: items,
            expiration: 'never',
            documentId: 'AbCdEf123456',
          }),
          credentials: 'include',
        },
      );
    });
  });

  describe('uploadToR2', () => {
    it('Presigned PUT URLに対して、署名に含まれる Content-Type と If-None-Match だけを付与してバイナリを送信する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
        } as Response),
      );

      const blob = new Blob(['hello world'], { type: 'text/markdown' });
      await uploadToR2('https://r2.example.com/put-url', blob, 'text/markdown');

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'https://r2.example.com/put-url',
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'text/markdown',
            'If-None-Match': '*',
          },
          body: blob,
        },
      );
    });

    it('R2アップロード失敗時にApiErrorをthrowする。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 403,
        } as Response),
      );

      const blob = new Blob(['test'], { type: 'image/png' });

      await expect(
        uploadToR2('https://r2.example.com/put-url', blob, 'image/png'),
      ).rejects.toThrow(ApiError);
    });
  });

  describe('commitDocument', () => {
    it('正常時にコミットAPIへPOST送信し、発行されたSlug・URLを受信する。', async () => {
      const mockResponse: DocumentCommitResponse = {
        id: 'AbCdEf123456',
        url: '/p/AbCdEf123456',
        title: 'テスト文書',
        editToken: 'pt_edt_0123456789abcdef0123456789abcdef0123456789a',
        modifyToken: 'pt_mod_0123456789abcdef0123456789abcdef0123456789a',
        expiresAt: '2026-11-05T00:00:00.000Z',
        createdAt: '2026-10-29T00:00:00.000Z',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 201,
          json: async () => mockResponse,
        } as Response),
      );

      const payload: DocumentCommitRequest = {
        title: 'テスト文書',
        contentR2Key: 'temp/uploads/uuid/content.md',
        attachments: [],
        expiration: '7days',
      };

      const result = await commitDocument(payload, 'http://localhost:8787');

      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/documents',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          // ログイン中の公開を所有者に結び付けるため、別のオリジンの API へもセッションの Cookie を送る。
          credentials: 'include',
        }),
      );
      expect(result).toEqual(mockResponse);
    });

    it('コミットAPIがエラーを返却した場合にApiErrorをthrowする。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
          json: async () => ({
            error: {
              message: 'データベースの書き込みに失敗しました。',
            },
          }),
        } as Response),
      );

      const payload: DocumentCommitRequest = {
        title: 'テスト文書',
        contentR2Key: 'temp/uploads/uuid/content.md',
        attachments: [],
        expiration: '7days',
      };

      await expect(
        commitDocument(payload, 'http://localhost:8787'),
      ).rejects.toThrow('データベースの書き込みに失敗しました。');
    });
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

  describe('fetchSiteConfig', () => {
    it('サイト設定を取得し、Cookie を送らずに要求。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ allowAnonymousUpload: false }),
        } as unknown as Response),
      );

      const config = await fetchSiteConfig('http://localhost:8787');

      expect(config).toEqual({
        allowAnonymousUpload: false,
        editProtectedFolders: null,
      });
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/config',
        { method: 'GET' },
      );
    });

    it('応答の状態が不正な場合、状態を持つ ApiError で失敗。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 500,
        } as unknown as Response),
      );

      await expect(
        fetchSiteConfig('http://localhost:8787'),
      ).rejects.toMatchObject({ name: 'ApiError', status: 500 });
    });

    it('応答の形式が不正な場合、ApiError で失敗。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ allowAnonymousUpload: 'false' }),
        } as unknown as Response),
      );

      await expect(
        fetchSiteConfig('http://localhost:8787'),
      ).rejects.toMatchObject({ name: 'ApiError' });
    });

    it('接続に失敗した場合、状態 0 の ApiError で失敗。', async () => {
      vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));

      await expect(
        fetchSiteConfig('http://localhost:8787'),
      ).rejects.toMatchObject({ name: 'ApiError', status: 0 });
    });
  });

  describe('fetchCurrentUser', () => {
    it('認証済みユーザー情報が存在する場合、ユーザーオブジェクトを返却する。', async () => {
      const mockUser = {
        provider: 'github',
        providerUserId: '12345',
        username: 'octocat',
        avatarUrl: null,
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ user: mockUser }),
        } as unknown as Response),
      );

      const user = await fetchCurrentUser('http://localhost:8787');
      expect(user).toEqual(mockUser);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/auth/me',
        { method: 'GET', credentials: 'include' },
      );
    });

    it('未認証時は null を返却する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ user: null }),
        } as unknown as Response),
      );

      const user = await fetchCurrentUser('http://localhost:8787');
      expect(user).toBeNull();
    });

    it('401 の応答は、未ログインとして null を返却する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          json: async () => ({ error: { message: 'ログインが必要です。' } }),
        } as unknown as Response),
      );

      expect(await fetchCurrentUser('http://localhost:8787')).toBeNull();
    });

    it('5xx の応答は、未ログインとして扱わず、ステータスを保持した ApiError を送出する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 503,
          json: async () => ({}),
        } as unknown as Response),
      );

      await expect(
        fetchCurrentUser('http://localhost:8787'),
      ).rejects.toMatchObject({ name: 'ApiError', status: 503 });
    });

    it('通信に失敗した場合は、未ログインとして扱わず、status が 0 の ApiError を送出する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
      );

      await expect(
        fetchCurrentUser('http://localhost:8787'),
      ).rejects.toMatchObject({ name: 'ApiError', status: 0 });
    });

    it('応答の本文を解釈できない場合は、未ログインとして扱わず ApiError を送出する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError('Unexpected token');
          },
        } as unknown as Response),
      );

      await expect(
        fetchCurrentUser('http://localhost:8787'),
      ).rejects.toBeInstanceOf(ApiError);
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

  describe('updateDocument', () => {
    const payload = {
      title: 'タイトル',
      contentR2Key: 'k.md',
      attachments: [],
    };

    it('トークンを指定すると Authorization に付け、セッションの Cookie も送る設定で PUT する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({}),
        } as unknown as Response),
      );

      await updateDocument(
        'AbCdEf123456',
        payload,
        'pt_edt_x',
        'http://localhost:8787',
      );

      const init = vi.mocked(globalThis.fetch).mock.calls[0][1] as RequestInit;
      expect(init.method).toBe('PUT');
      expect(init.credentials).toBe('include');
      expect((init.headers as Record<string, string>).Authorization).toBe(
        'Bearer pt_edt_x',
      );
    });

    it('トークンが null のときは Authorization を付けず、Cookie のセッションで認可させる。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({}),
        } as unknown as Response),
      );

      await updateDocument(
        'AbCdEf123456',
        payload,
        null,
        'http://localhost:8787',
      );

      const init = vi.mocked(globalThis.fetch).mock.calls[0][1] as RequestInit;
      expect(init.credentials).toBe('include');
      expect(init.headers).not.toHaveProperty('Authorization');
    });
  });

  describe('logout', () => {
    it('正常時にログアウトAPIへPOSTリクエストを送信する。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({ success: true }),
        } as unknown as Response),
      );

      const result = await logout('http://localhost:8787');
      expect(result).toEqual({ success: true });
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/auth/logout',
        { method: 'POST', credentials: 'include' },
      );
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

  describe('fetchUserTokens', () => {
    it('正常時にGETリクエストを送信し、トークン一覧を取得する。', async () => {
      const mockResponse = {
        tokens: [
          {
            id: 'token-uuid-1',
            name: 'CLI Token',
            tokenMasked: 'pmd_pat_...abcd',
            scopes: ['documents:read', 'documents:write'],
            expiresAt: '2026-12-01T00:00:00.000Z',
            lastUsedAt: null,
            createdAt: '2026-11-01T00:00:00.000Z',
          },
        ],
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => mockResponse,
        } as unknown as Response),
      );

      const result = await fetchUserTokens('http://localhost:8787');
      expect(result).toEqual(mockResponse);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/user/tokens',
        {
          method: 'GET',
          credentials: 'include',
        },
      );
    });

    it('APIエラー時に適切なエラーメッセージを含む ApiError を投げる。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 401,
          json: async () => ({
            error: { message: '認証が必要です。' },
          }),
        } as unknown as Response),
      );

      await expect(fetchUserTokens('http://localhost:8787')).rejects.toThrow(
        '認証が必要です。',
      );
    });
  });

  describe('createUserToken', () => {
    it('正常時にPOSTリクエストを送信し、平文トークンを含む新規トークン情報を取得する。', async () => {
      const mockPayload = {
        name: 'New Token',
        scopes: ['documents:read' as const, 'documents:write' as const],
        expiration: '30days' as const,
      };

      const mockResponse = {
        id: 'new-token-uuid',
        name: 'New Token',
        token: 'pmd_pat_1234567890123456789012345678901234567890123',
        scopes: ['documents:read', 'documents:write'],
        expiresAt: '2026-12-01T00:00:00.000Z',
        createdAt: '2026-11-01T00:00:00.000Z',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 201,
          json: async () => mockResponse,
        } as unknown as Response),
      );

      const result = await createUserToken(
        mockPayload,
        'http://localhost:8787',
      );
      expect(result).toEqual(mockResponse);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/user/tokens',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          credentials: 'include',
          body: JSON.stringify(mockPayload),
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
            error: { message: 'トークン名を入力してください。' },
          }),
        } as unknown as Response),
      );

      await expect(
        createUserToken(
          {
            name: '',
            scopes: ['documents:read'],
            expiration: '30days',
          },
          'http://localhost:8787',
        ),
      ).rejects.toThrow('トークン名を入力してください。');
    });
  });

  describe('deleteUserToken', () => {
    it('正常時にDELETEリクエストを送信し、削除完了結果を取得する。', async () => {
      const mockResponse = { success: true };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => mockResponse,
        } as unknown as Response),
      );

      const result = await deleteUserToken(
        'token-to-delete',
        'http://localhost:8787',
      );
      expect(result).toEqual(mockResponse);
      expect(globalThis.fetch).toHaveBeenCalledWith(
        'http://localhost:8787/api/user/tokens/token-to-delete',
        {
          method: 'DELETE',
          credentials: 'include',
        },
      );
    });

    it('APIエラー時に適切なエラーメッセージを含む ApiError を投げる。', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 404,
          json: async () => ({
            error: { message: '指定されたトークンが見つかりません。' },
          }),
        } as unknown as Response),
      );

      await expect(
        deleteUserToken('missing-token-id', 'http://localhost:8787'),
      ).rejects.toThrow('指定されたトークンが見つかりません。');
    });
  });
});

describe('`Retry-After` の読み取り(`parseRetryAfterSeconds`)', () => {
  it.each([
    ['30', 30],
    [' 7 ', 7],
    ['0', 0],
  ])('秒数の形式の %j は %i にする。', (value, expected) => {
    expect(parseRetryAfterSeconds(value)).toBe(expected);
  });

  it.each([null, '', '-1', '1.5', 'abc', 'Wed, 21 Oct 2026 07:28:00 GMT'])(
    '読めない値 %j は `undefined` にする。',
    (value) => {
      expect(parseRetryAfterSeconds(value)).toBeUndefined();
    },
  );
});

describe('`ApiError` の `retryAfterSeconds`', () => {
  it('指定が無ければ `undefined`、あれば指定の値を持つ。', () => {
    expect(new ApiError('x', 429).retryAfterSeconds).toBeUndefined();
    expect(
      new ApiError('x', 429, undefined, { retryAfterSeconds: 9 })
        .retryAfterSeconds,
    ).toBe(9);
  });
});
