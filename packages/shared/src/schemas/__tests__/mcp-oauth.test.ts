import { describe, expect, it } from 'vitest';
import {
  MAX_MCP_OAUTH_AUTHORIZATION_QUERY_LENGTH,
  MAX_MCP_OAUTH_CLIENT_NAME_LENGTH,
} from '../../constants/mcp-oauth.ts';
import {
  createMcpOAuthClientRequestSchema,
  createMcpOAuthClientResponseSchema,
  mcpOAuthAuthorizationInfoSchema,
  mcpOAuthClientListResponseSchema,
  mcpOAuthDecisionRequestSchema,
  mcpOAuthDecisionResponseSchema,
} from '../mcp-oauth.ts';

const REDIRECT_URI =
  'https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-abc';

describe('createMcpOAuthClientRequestSchema', () => {
  it('前後の空白を除いた名前とリダイレクト URI の受け付けに成功。', () => {
    const parsed = createMcpOAuthClientRequestSchema.parse({
      name: '  Gemini  ',
      redirectUri: ` ${REDIRECT_URI}\n`,
    });

    expect(parsed).toEqual({ name: 'Gemini', redirectUri: REDIRECT_URI });
  });

  it('名前の上限ちょうどの受け付けに成功。', () => {
    const result = createMcpOAuthClientRequestSchema.safeParse({
      name: 'a'.repeat(MAX_MCP_OAUTH_CLIENT_NAME_LENGTH),
      redirectUri: REDIRECT_URI,
    });

    expect(result.success).toBe(true);
  });

  it.each([
    ['名前が空白だけ', { name: '   ', redirectUri: REDIRECT_URI }, 'name'],
    [
      '名前が長すぎる',
      {
        name: 'a'.repeat(MAX_MCP_OAUTH_CLIENT_NAME_LENGTH + 1),
        redirectUri: REDIRECT_URI,
      },
      'name',
    ],
    ['名前がない', { redirectUri: REDIRECT_URI }, 'name'],
    [
      'リダイレクト URI が許可外',
      { name: 'Gemini', redirectUri: 'https://example.com/r/abc' },
      'redirectUri',
    ],
    ['リダイレクト URI がない', { name: 'Gemini' }, 'redirectUri'],
  ])('不正な要求の拒否に成功。 (%s)', (_label, input, field) => {
    const result = createMcpOAuthClientRequestSchema.safeParse(input);

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path[0])).toEqual([field]);
  });

  it('リダイレクト URI の誤りの文言の取得に成功。', () => {
    const result = createMcpOAuthClientRequestSchema.safeParse({
      name: 'Gemini',
      redirectUri: 'https://example.com/r/abc',
    });

    expect(result.error?.issues[0]?.message).toBe(
      'リダイレクトURIは、接続先の追加画面でコピーした値を入力してください。',
    );
  });
});

describe('MCP の OAuth クライアントの応答', () => {
  const item = {
    id: 'pmd_oci_abc',
    name: 'Gemini',
    redirectUri: REDIRECT_URI,
    createdAt: '2026-12-25T00:00:00.000Z',
  };

  it('一覧の項目からの Client Secret の除去に成功。', () => {
    const parsed = mcpOAuthClientListResponseSchema.parse({
      clients: [{ ...item, clientSecret: 'secret' }],
    });

    expect(parsed.clients).toEqual([item]);
  });

  it('発行の応答の Client Secret の保持に成功。', () => {
    const response = { ...item, clientSecret: 'secret' };

    expect(createMcpOAuthClientResponseSchema.parse(response)).toEqual(
      response,
    );
    expect(createMcpOAuthClientResponseSchema.safeParse(item).success).toBe(
      false,
    );
  });

  it('ISO 8601 でない作成日時の拒否に成功。', () => {
    const result = mcpOAuthClientListResponseSchema.safeParse({
      clients: [{ ...item, createdAt: '2026-12-25 00:00:00' }],
    });

    expect(result.success).toBe(false);
  });
});

describe('mcpOAuthAuthorizationInfoSchema', () => {
  const consent = {
    status: 'consent',
    clientName: 'Gemini',
    redirectHost: 'oauth-redirect.googleusercontent.com',
    scopes: ['documents:read', 'documents:delete'],
  };
  const rejected = {
    status: 'rejected',
    message: '権限の指定に誤りがあります。',
    redirectUrl: `${REDIRECT_URI}?error=invalid_scope`,
  };

  it.each([
    ['同意を求める内容', consent],
    ['要求の誤り', rejected],
  ])('応答の受け付けに成功。 (%s)', (_label, response) => {
    expect(mcpOAuthAuthorizationInfoSchema.parse(response)).toEqual(response);
  });

  it.each([
    ['知らない状態', { ...consent, status: 'unknown' }],
    ['知らない権限', { ...consent, scopes: ['documents:admin'] }],
    ['戻り先の URL が無い誤り', { status: 'rejected', message: 'x' }],
  ])('不正な応答の拒否に成功。 (%s)', (_label, response) => {
    expect(mcpOAuthAuthorizationInfoSchema.safeParse(response).success).toBe(
      false,
    );
  });
});

describe('mcpOAuthDecisionRequestSchema', () => {
  const request = {
    query: 'response_type=code&client_id=pmd_oci_abc',
    decision: 'allow',
    scopes: ['documents:read'],
  };

  it('重複した権限をまとめることに成功。', () => {
    const parsed = mcpOAuthDecisionRequestSchema.parse({
      ...request,
      scopes: ['documents:read', 'documents:write', 'documents:read'],
    });

    expect(parsed.scopes).toEqual(['documents:read', 'documents:write']);
  });

  it('拒否の、権限なしの受け付けに成功。', () => {
    const result = mcpOAuthDecisionRequestSchema.safeParse({
      ...request,
      decision: 'deny',
      scopes: [],
    });

    expect(result.success).toBe(true);
  });

  it('長い state を持つクエリの受け付けに成功。', () => {
    // Gemini の state は 1,000 文字を超える。定数を下げても気付けるように、長さを直接指定する。
    const query = `response_type=code&state=${'a'.repeat(2000)}`;

    expect(
      mcpOAuthDecisionRequestSchema.safeParse({ ...request, query }).success,
    ).toBe(true);
  });

  it('クエリの長さの上限の受け付けと、超過の拒否に成功。', () => {
    const atLimit = 'a'.repeat(MAX_MCP_OAUTH_AUTHORIZATION_QUERY_LENGTH);

    expect(
      mcpOAuthDecisionRequestSchema.safeParse({ ...request, query: atLimit })
        .success,
    ).toBe(true);
    expect(
      mcpOAuthDecisionRequestSchema.safeParse({
        ...request,
        query: `${atLimit}a`,
      }).success,
    ).toBe(false);
  });

  it.each([
    ['クエリが空', { ...request, query: '' }],
    ['知らない選択', { ...request, decision: 'later' }],
    ['知らない権限', { ...request, scopes: ['documents:admin'] }],
    ['権限の指定が無い', { query: request.query, decision: 'allow' }],
  ])('不正な要求の拒否に成功。 (%s)', (_label, input) => {
    expect(mcpOAuthDecisionRequestSchema.safeParse(input).success).toBe(false);
  });
});

describe('mcpOAuthDecisionResponseSchema', () => {
  it('戻り先の URL の受け付けに成功。', () => {
    const response = { redirectUrl: `${REDIRECT_URI}?code=abc` };

    expect(mcpOAuthDecisionResponseSchema.parse(response)).toEqual(response);
  });

  it.each([
    ['相対パス', '/relative'],
    ['スクリプト', 'javascript:alert(1)'],
    ['暗号化なし', 'http://oauth-redirect.googleusercontent.com/r/abc'],
    ['区切りが無い', 'https:oauth-redirect.googleusercontent.com/r/abc'],
    ['区切りが 1 つ', 'https:/oauth-redirect.googleusercontent.com/r/abc'],
  ])('https でない戻り先の拒否に成功。 (%s)', (_label, redirectUrl) => {
    expect(
      mcpOAuthDecisionResponseSchema.safeParse({ redirectUrl }).success,
    ).toBe(false);
    expect(
      mcpOAuthAuthorizationInfoSchema.safeParse({
        status: 'rejected',
        message: 'x',
        redirectUrl,
      }).success,
    ).toBe(false);
  });
});
