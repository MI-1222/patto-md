import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../client';
import { fetchUserProfile, updateUserProfile } from '../userProfile';
import { installFetchMock, jsonResponse } from '../../../test-utils/fetch';

const BASE = 'https://api.example.test';

describe('表示名の API クライアント(`userProfile`)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = installFetchMock();
  });

  it('取得は Cookie を送り、表示名を返す。', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ displayName: '山田' }));

    const result = await fetchUserProfile(BASE);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE}/api/user/profile`);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('include');
    expect(result).toEqual({ displayName: '山田' });
  });

  it('未設定の応答は `null` を返す。', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ displayName: null }));

    expect(await fetchUserProfile(BASE)).toEqual({ displayName: null });
  });

  it('保存は PUT で表示名を JSON として送り、保存された値を返す。', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ displayName: '山田 太郎' }));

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
    fetchMock.mockResolvedValue(jsonResponse({ displayName: null }));

    await updateUserProfile(null, BASE);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({ displayName: null });
  });

  it('失敗の応答は、サーバーの文言とステータスの `ApiError` にする。', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: '表示名を入力してください。' } }, 400),
    );

    const error = await updateUserProfile('', BASE).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(400);
    expect((error as ApiError).message).toBe('表示名を入力してください。');
  });

  it('未ログインは 401 の `ApiError` にする。', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: '要ログイン' } }, 401),
    );

    const error = await fetchUserProfile(BASE).catch((e: unknown) => e);

    expect((error as ApiError).status).toBe(401);
  });

  it('接続に失敗した場合は、ステータス 0 の `ApiError` にする。', async () => {
    fetchMock.mockRejectedValue(new Error('network'));

    const error = await fetchUserProfile(BASE).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(0);
    expect((error as ApiError).message).toBe(
      '表示名の取得APIへの接続に失敗しました: network',
    );
  });

  it('失敗の応答の本文を解釈できない場合は、操作名から作る文言にする。', async () => {
    fetchMock.mockResolvedValue(new Response('boom', { status: 500 }));

    const error = await updateUserProfile('山田', BASE).catch(
      (e: unknown) => e,
    );

    expect((error as ApiError).status).toBe(500);
    expect((error as ApiError).message).toBe('表示名の保存に失敗しました。');
  });

  it('成功の応答の本文を解釈できない場合は、応答のステータスの `ApiError` にする。', async () => {
    fetchMock.mockResolvedValue(new Response('not json', { status: 200 }));

    const error = await fetchUserProfile(BASE).catch((e: unknown) => e);

    expect((error as ApiError).status).toBe(200);
    expect((error as ApiError).message).toBe(
      '表示名の取得の応答を解釈できませんでした。',
    );
  });

  it('応答の形が想定と違う場合は、502 の `ApiError` にする。', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ displayName: 123 }));

    const error = await fetchUserProfile(BASE).catch((e: unknown) => e);

    expect((error as ApiError).status).toBe(502);
    expect((error as ApiError).message).toBe(
      '表示名の取得の応答の形式が不正です。',
    );
  });

  it.each([
    ['表示名の項目が無い', {}],
    ['本文が null', null],
  ])('%s場合は、502 の `ApiError` にする。', async (_name, body) => {
    fetchMock.mockResolvedValue(jsonResponse(body));

    const error = await fetchUserProfile(BASE).catch((e: unknown) => e);

    expect((error as ApiError).status).toBe(502);
  });
});
