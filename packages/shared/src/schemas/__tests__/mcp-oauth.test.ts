import { describe, expect, it } from 'vitest';
import { MAX_MCP_OAUTH_CLIENT_NAME_LENGTH } from '../../constants/mcp-oauth.ts';
import {
  createMcpOAuthClientRequestSchema,
  createMcpOAuthClientResponseSchema,
  mcpOAuthClientListResponseSchema,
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
