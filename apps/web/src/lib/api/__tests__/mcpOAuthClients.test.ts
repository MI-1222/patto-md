import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../client';
import {
  createMcpOAuthClient,
  deleteMcpOAuthClient,
  fetchMcpOAuthClients,
} from '../mcpOAuthClients';
import { installFetchMock, jsonResponse } from '../../../test-utils/fetch';

const BASE = 'https://api.example.test';
const ITEM = {
  id: 'pmd_oci_abc',
  name: 'Gemini',
  redirectUri: 'https://oauth-redirect.googleusercontent.com/r/abc',
  createdAt: '2026-12-25T00:00:00.000Z',
};

describe('MCP の OAuth クライアントの API クライアント(`mcpOAuthClients`)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = installFetchMock();
  });

  /** 1 回目の要求の URL と設定。 */
  const firstCall = () => fetchMock.mock.calls[0] as [string, RequestInit];

  it('Cookie を付けた一覧の取得に成功。', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ clients: [ITEM] }));

    const result = await fetchMcpOAuthClients(BASE);

    const [url, init] = firstCall();
    expect(url).toBe(`${BASE}/api/user/oauth-clients`);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('include');
    expect(result.clients).toEqual([ITEM]);
  });

  it('名前とリダイレクト URI を送る発行に成功。', async () => {
    const response = { ...ITEM, clientSecret: 'pmd_ocs_secret' };
    fetchMock.mockResolvedValue(jsonResponse(response, 201));
    const payload = { name: 'Gemini', redirectUri: ITEM.redirectUri };

    const result = await createMcpOAuthClient(payload, BASE);

    const [url, init] = firstCall();
    expect(url).toBe(`${BASE}/api/user/oauth-clients`);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual(payload);
    expect(result).toEqual(response);
  });

  it('ID を符号化した削除の要求に成功。', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }));

    await deleteMcpOAuthClient('a/b', BASE);

    const [url, init] = firstCall();
    expect(url).toBe(`${BASE}/api/user/oauth-clients/a%2Fb`);
    expect(init.method).toBe('DELETE');
  });

  it('失敗の応答からの、文言とステータスを持つ `ApiError` への変換に成功。', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: '上限です。' } }, 409),
    );

    const error = await createMcpOAuthClient(
      { name: 'Gemini', redirectUri: ITEM.redirectUri },
      BASE,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(409);
    expect((error as ApiError).message).toBe('上限です。');
  });

  it('削除の失敗の応答からの `ApiError` への変換に成功。', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: { message: '対象がありません。' } }, 404),
    );

    await expect(
      deleteMcpOAuthClient('pmd_oci_abc', BASE),
    ).rejects.toMatchObject({ status: 404, message: '対象がありません。' });
  });

  it.each([
    ['一覧', () => fetchMcpOAuthClients(BASE), { clients: 'none' }],
    [
      'Client Secret の無い発行',
      () =>
        createMcpOAuthClient(
          { name: 'Gemini', redirectUri: ITEM.redirectUri },
          BASE,
        ),
      ITEM,
    ],
    ['削除', () => deleteMcpOAuthClient('pmd_oci_abc', BASE), {}],
  ])(
    '形の違う応答の 502 の `ApiError` への変換に成功。 (%s)',
    async (_label, send, body) => {
      fetchMock.mockResolvedValue(jsonResponse(body));

      await expect(send()).rejects.toMatchObject({ status: 502 });
    },
  );
});
