import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../api/client';
import {
  buildCollabWebSocketUrl,
  getCollabTicketErrorCode,
  requestCollabTicket,
} from '../ticket';

const BASE = 'https://api.example.test';

/** JSON の応答を作る。 */
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('同時編集のチケット(`ticket`)', () => {
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  describe('requestCollabTicket', () => {
    it('トークンを Bearer で送り、チケットと権限を返す。', async () => {
      fetchMock.mockResolvedValue(
        json({
          ticket: 'a.b.c',
          expiresAt: '2026-12-19T00:01:00.000Z',
          role: 'modify',
        }),
      );

      const result = await requestCollabTicket('doc-1', {
        token: 'pt_mod_x',
        baseUrl: BASE,
      });

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${BASE}/api/documents/doc-1/collab/ticket`);
      expect(init.method).toBe('POST');
      expect(init.credentials).toBe('include');
      expect(init.cache).toBe('no-store');
      expect((init.headers as Record<string, string>).Authorization).toBe(
        'Bearer pt_mod_x',
      );
      expect(result).toEqual({
        ticket: 'a.b.c',
        expiresAt: '2026-12-19T00:01:00.000Z',
        role: 'modify',
      });
    });

    it('トークンを持たない所有者は、`Authorization` を付けず、Cookie で認可させる。', async () => {
      fetchMock.mockResolvedValue(
        json({ ticket: 'a.b.c', expiresAt: 'x', role: 'edit' }),
      );

      await requestCollabTicket('doc-1', { token: null, baseUrl: BASE });

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(init.headers).toEqual({});
      expect(init.credentials).toBe('include');
    });

    it('文書の ID は、URL 用に符号化する。', async () => {
      fetchMock.mockResolvedValue(
        json({ ticket: 'a.b.c', expiresAt: 'x', role: 'edit' }),
      );

      await requestCollabTicket('a/b', { token: null, baseUrl: BASE });

      expect(fetchMock.mock.calls[0][0]).toBe(
        `${BASE}/api/documents/a%2Fb/collab/ticket`,
      );
    });

    it('失敗の応答は、サーバーの文言とステータスの `ApiError` にする。', async () => {
      fetchMock.mockResolvedValue(
        json({ error: { message: '閲覧の認証が必要です。' } }, 403),
      );

      const error = await requestCollabTicket('doc-1', {
        token: null,
        baseUrl: BASE,
      }).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(403);
      expect((error as ApiError).message).toBe('閲覧の認証が必要です。');
    });

    it('断りの種別が付いた応答は、`ApiError` から種別を取り出せる。', async () => {
      fetchMock.mockResolvedValue(
        json({ error: { message: '混雑', code: 'COLLAB_ROOMS_FULL' } }, 503),
      );

      const error = await requestCollabTicket('doc-1', {
        token: null,
        baseUrl: BASE,
      }).catch((e: unknown) => e);

      expect(getCollabTicketErrorCode(error)).toBe('COLLAB_ROOMS_FULL');
      expect(getCollabTicketErrorCode(new Error('x'))).toBeNull();
    });

    it('回数の上限 (429) の応答は、`Retry-After` の秒数を `ApiError` へ引き継ぐ。', async () => {
      fetchMock.mockResolvedValue(
        new Response(JSON.stringify({ error: { message: '上限' } }), {
          status: 429,
          headers: { 'Retry-After': '12' },
        }),
      );

      const error = await requestCollabTicket('doc-1', {
        token: null,
        baseUrl: BASE,
      }).catch((e: unknown) => e);

      expect((error as ApiError).status).toBe(429);
      expect((error as ApiError).retryAfterSeconds).toBe(12);
    });

    it('接続に失敗した場合は、ステータス 0 の `ApiError` にする。', async () => {
      fetchMock.mockRejectedValue(new Error('network'));

      const error = await requestCollabTicket('doc-1', {
        token: null,
        baseUrl: BASE,
      }).catch((e: unknown) => e);

      expect((error as ApiError).status).toBe(0);
    });

    it.each([
      [{ expiresAt: 'x', role: 'edit' }],
      [{ ticket: 'a.b.c', expiresAt: 'x', role: 'view' }],
      [{ ticket: 1, expiresAt: 'x', role: 'edit' }],
      [null],
    ])(
      '応答の形が想定と違う場合は、502 の `ApiError` にする。',
      async (body) => {
        fetchMock.mockResolvedValue(json(body));

        const error = await requestCollabTicket('doc-1', {
          token: null,
          baseUrl: BASE,
        }).catch((e: unknown) => e);

        expect((error as ApiError).status).toBe(502);
      },
    );
  });

  describe('buildCollabWebSocketUrl', () => {
    it('https は wss、http は ws にして、チケットを付ける。', () => {
      expect(
        buildCollabWebSocketUrl('https://api.example.test', 'doc-1', 'a.b.c'),
      ).toBe('wss://api.example.test/api/documents/doc-1/collab?ticket=a.b.c');
      expect(
        buildCollabWebSocketUrl('http://localhost:8787', 'doc-1', 'a.b.c'),
      ).toBe('ws://localhost:8787/api/documents/doc-1/collab?ticket=a.b.c');
    });

    it('ベース URL の末尾のパスは引き継がず、チケットは符号化する。', () => {
      const url = new URL(
        buildCollabWebSocketUrl(
          'https://api.example.test/ignored',
          'doc-1',
          'a b&c',
        ),
      );

      expect(url.pathname).toBe('/api/documents/doc-1/collab');
      expect(url.searchParams.get('ticket')).toBe('a b&c');
    });
  });
});
