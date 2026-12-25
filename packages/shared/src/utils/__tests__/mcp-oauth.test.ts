import { describe, expect, it } from 'vitest';
import { MAX_MCP_OAUTH_REDIRECT_URI_LENGTH } from '../../constants/mcp-oauth.ts';
import { isAllowedMcpOAuthRedirectUri } from '../mcp-oauth.ts';

const HOST = 'oauth-redirect.googleusercontent.com';

describe('isAllowedMcpOAuthRedirectUri', () => {
  it.each([
    `https://${HOST}/r/user_bound_custom-mcp-0123456789`,
    `https://${HOST}/a/abc`,
    'https://oauth-redirect-sandbox.googleusercontent.com/r/abc',
    'https://oauth-redirect-test.googleusercontent.com/a/abc',
    `https://${HOST}/r/abc?user=1`,
  ])('許可するリダイレクト URI の受け付けに成功。 %s', (value) => {
    expect(isAllowedMcpOAuthRedirectUri(value)).toBe(true);
  });

  it.each([
    ['空文字', ''],
    ['URL でない', 'oauth-redirect'],
    ['http', `http://${HOST}/r/abc`],
    ['別のスキーム', `javascript://${HOST}/r/abc`],
    ['別のホスト', 'https://example.com/r/abc'],
    ['サブドメイン', `https://evil.${HOST}/r/abc`],
    ['ホストの後ろに追加', `https://${HOST}.example.com/r/abc`],
    ['末尾のドット', `https://${HOST}./r/abc`],
    ['大文字のホスト', 'https://OAuth-Redirect.googleusercontent.com/r/abc'],
    ['ユーザー情報', `https://user@${HOST}/r/abc`],
    ['パスワードだけ', `https://:password@${HOST}/r/abc`],
    ['ユーザー情報で偽装', `https://${HOST}@example.com/r/abc`],
    ['ポートの指定', `https://${HOST}:8443/r/abc`],
    ['既定ポートの明示', `https://${HOST}:443/r/abc`],
    ['バックスラッシュ', `https://${HOST}\\r\\abc`],
    ['フラグメント', `https://${HOST}/r/abc#x`],
    ['空のフラグメント', `https://${HOST}/r/abc#`],
    ['パスなし', `https://${HOST}`],
    ['別のパス', `https://${HOST}/x/abc`],
    ['パスの先頭だけ', `https://${HOST}/r/`],
    ['似たパス', `https://${HOST}/redirect/abc`],
    ['親ディレクトリ', `https://${HOST}/r/../x/abc`],
    ['符号化した親ディレクトリ', `https://${HOST}/r/%2e%2e/x/abc`],
    ['前後の空白', ` https://${HOST}/r/abc `],
    ['改行の混入', `https://${HOST}/r/a\nbc`],
  ])('許可しないリダイレクト URI の拒否に成功。 (%s)', (_label, value) => {
    expect(isAllowedMcpOAuthRedirectUri(value)).toBe(false);
  });

  it('長さの上限ちょうどの受け付けと、1 文字の超過の拒否に成功。', () => {
    const base = `https://${HOST}/r/`;
    const atLimit = base.padEnd(MAX_MCP_OAUTH_REDIRECT_URI_LENGTH, 'a');

    expect(isAllowedMcpOAuthRedirectUri(atLimit)).toBe(true);
    expect(isAllowedMcpOAuthRedirectUri(`${atLimit}a`)).toBe(false);
  });
});
