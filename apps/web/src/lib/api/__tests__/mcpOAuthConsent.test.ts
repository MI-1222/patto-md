import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../client';
import { isOtherAccountError } from '../errors';
import {
  decideMcpOAuthAuthorization,
  fetchMcpOAuthAuthorization,
} from '../mcpOAuthConsent';
import { installFetchMock, jsonResponse } from '../../../test-utils/fetch';

const BASE = 'https://api.example.test';
// `URLSearchParams` で組み直すと変わる `%20` を含める。
const QUERY = 'client_id=pmd_oci_abc&state=a%2Bb%20c';
const CONSENT = {
  status: 'consent',
  clientName: 'Gemini',
  redirectHost: 'oauth-redirect.googleusercontent.com',
  scopes: ['documents:read'],
};
const REDIRECT_URL = 'https://oauth-redirect.googleusercontent.com/r/a?code=x';

describe('MCP の OAuth の同意の API クライアント(`mcpOAuthConsent`)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = installFetchMock();
  });

  /** 1 回目の要求の URL と設定。 */
  const firstCall = () => fetchMock.mock.calls[0] as [string, RequestInit];

  it('認可の要求のクエリを、そのまま付けた取得に成功。', async () => {
    fetchMock.mockResolvedValue(jsonResponse(CONSENT));

    const result = await fetchMcpOAuthAuthorization(QUERY, BASE);

    const [url, init] = firstCall();
    expect(url).toBe(`${BASE}/api/oauth/authorize?${QUERY}`);
    expect(init.method).toBe('GET');
    expect(init.credentials).toBe('include');
    expect(result).toEqual(CONSENT);
  });

  it('接続元へ戻す誤りの取得に成功。', async () => {
    const rejected = {
      status: 'rejected',
      message: '対応していない権限が指定されています。',
      redirectUrl: REDIRECT_URL,
    };
    fetchMock.mockResolvedValue(jsonResponse(rejected));

    await expect(fetchMcpOAuthAuthorization(QUERY, BASE)).resolves.toEqual(
      rejected,
    );
  });

  it('選択の送信と、戻り先の取得に成功。', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ redirectUrl: REDIRECT_URL }));
    const payload = {
      query: QUERY,
      decision: 'allow' as const,
      scopes: ['documents:read' as const],
    };

    const result = await decideMcpOAuthAuthorization(payload, BASE);

    const [url, init] = firstCall();
    expect(url).toBe(`${BASE}/api/oauth/authorize`);
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(JSON.parse(String(init.body))).toEqual(payload);
    expect(result).toEqual({ redirectUrl: REDIRECT_URL });
  });

  it('`https` でない戻り先を持つ応答の拒否に成功。', async () => {
    fetchMock.mockImplementation(async () =>
      jsonResponse({ redirectUrl: 'javascript:alert(1)' }),
    );

    await expect(
      decideMcpOAuthAuthorization(
        { query: QUERY, decision: 'deny', scopes: [] },
        BASE,
      ),
    ).rejects.toMatchObject({ status: 502 });

    fetchMock.mockImplementation(async () =>
      jsonResponse({
        status: 'rejected',
        message: '対応していない権限が指定されています。',
        redirectUrl: 'javascript:alert(1)',
      }),
    );

    await expect(fetchMcpOAuthAuthorization(QUERY, BASE)).rejects.toMatchObject(
      { status: 502 },
    );
  });

  it('発行者と違うアカウントの断りの判定に成功。', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        {
          error: {
            message: '別のアカウントで発行されています。',
            details: { reason: 'mcp_oauth_other_account' },
          },
        },
        403,
      ),
    );

    const error = await fetchMcpOAuthAuthorization(QUERY, BASE).catch(
      (cause: unknown) => cause,
    );

    expect(isOtherAccountError(error)).toBe(true);
    const details = { reason: 'mcp_oauth_other_account' };
    expect(isOtherAccountError(new ApiError('別の 403', 403))).toBe(false);
    expect(
      isOtherAccountError(
        new ApiError('別の理由', 403, { reason: 'document_modified' }),
      ),
    ).toBe(false);
    expect(isOtherAccountError(new ApiError('別の状態', 400, details))).toBe(
      false,
    );
    expect(isOtherAccountError(new Error('失敗'))).toBe(false);
  });
});
