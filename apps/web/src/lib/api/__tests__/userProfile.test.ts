import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../client';
import { fetchUserProfile, updateUserProfile } from '../userProfile';

const BASE = 'https://api.example.test';

/** JSON の応答を作る。 */
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('表示名の API クライアント(`userProfile`)', () => {
  const originalFetch = globalThis.fetch;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('取得は Cookie を送り、表示名を返す。', async () => {
    fetchMock.mockResolvedValue(json({ displayName: '山田' }));

    const result = await fetchUserProfile(BASE);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/user/profile`);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('include');
    expect(result).toEqual({ displayName: '山田' });
  });

  it('未設定の応答は `null` を返す。', async () => {
    fetchMock.mockResolvedValue(json({ displayName: null }));

    expect(await fetchUserProfile(BASE)).toEqual({ displayName: null });
  });

  it('保存は PUT で表示名を JSON として送り、保存された値を返す。', async () => {
    fetchMock.mockResolvedValue(json({ displayName: '山田 太郎' }));

    const result = await updateUserProfile('山田  太郎', BASE);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.method).toBe('PUT');
    expect(JSON.parse(String(init.body))).toEqual({
      displayName: '山田  太郎',
    });
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json',
    );
    expect(result).toEqual({ displayName: '山田 太郎' });
  });

  it('`null` を送ると、設定を消す指定になる。', async () => {
    fetchMock.mockResolvedValue(json({ displayName: null }));

    await updateUserProfile(null, BASE);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ displayName: null });
  });

  it('失敗の応答は、サーバーの文言とステータスの `ApiError` にする。', async () => {
    fetchMock.mockResolvedValue(
      json({ error: { message: '表示名を入力してください。' } }, 400),
    );

    const error = await updateUserProfile('', BASE).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
    expect((error as ApiError).message).toBe('表示名を入力してください。');
  });

  it('未ログインは 401 の `ApiError` にする。', async () => {
    fetchMock.mockResolvedValue(
      json({ error: { message: '要ログイン' } }, 401),
    );

    const error = await fetchUserProfile(BASE).catch((e: unknown) => e);

    expect((error as ApiError).status).toBe(401);
  });

  it('接続に失敗した場合は、ステータス 0 の `ApiError` にする。', async () => {
    fetchMock.mockRejectedValue(new Error('network'));

    const error = await fetchUserProfile(BASE).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(0);
  });

  it('応答の形が想定と違う場合は、502 の `ApiError` にする。', async () => {
    fetchMock.mockResolvedValue(json({ displayName: 123 }));

    const error = await fetchUserProfile(BASE).catch((e: unknown) => e);

    expect((error as ApiError).status).toBe(502);
  });
});
