import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  fetchCurrentUser,
  fetchSiteConfig,
  logout,
  fetchUserTokens,
  createUserToken,
  deleteUserToken,
  ApiError,
} from '../client';

describe('APIクライアント(src/lib/api/client.ts)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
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
