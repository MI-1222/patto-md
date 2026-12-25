import { describe, expect, it } from 'vitest';
import {
  MCP_OAUTH_ACCESS_TOKEN_PREFIX,
  MCP_OAUTH_AUTHORIZATION_CODE_PREFIX,
  MCP_OAUTH_CLIENT_ID_PREFIX,
  MCP_OAUTH_CLIENT_SECRET_PREFIX,
  MCP_OAUTH_REFRESH_TOKEN_PREFIX,
} from '../mcp-oauth.ts';
import {
  CAPABILITY_TOKEN_PATTERN,
  EDIT_TOKEN_PREFIX,
  MODIFY_TOKEN_PREFIX,
  PAT_PATTERN,
  PAT_RAW_LENGTH,
  PATTO_PAT_PREFIX,
} from '../tokens.ts';

const OAUTH_PREFIXES = [
  MCP_OAUTH_CLIENT_ID_PREFIX,
  MCP_OAUTH_CLIENT_SECRET_PREFIX,
  MCP_OAUTH_AUTHORIZATION_CODE_PREFIX,
  MCP_OAUTH_ACCESS_TOKEN_PREFIX,
  MCP_OAUTH_REFRESH_TOKEN_PREFIX,
];

const EXISTING_PREFIXES = [
  PATTO_PAT_PREFIX,
  EDIT_TOKEN_PREFIX,
  MODIFY_TOKEN_PREFIX,
];

describe('MCP の OAuth の接頭辞', () => {
  it.each(OAUTH_PREFIXES)(
    '%s で始まる値の、PAT と能力トークンの形式との不一致に成功。',
    (prefix) => {
      // 本体の文字数を各形式と同じにして、接頭辞だけで区別できることを確かめる。
      const value = `${prefix}${'a'.repeat(PAT_RAW_LENGTH)}`;

      expect(PAT_PATTERN.test(value)).toBe(false);
      expect(CAPABILITY_TOKEN_PATTERN.test(value)).toBe(false);
    },
  );

  it('互いに、また既存の接頭辞と、前方一致しないことの確認に成功。', () => {
    for (const [index, prefix] of OAUTH_PREFIXES.entries()) {
      // 値ではなく位置で自分だけを除き、完全に同じ接頭辞も検出する。
      const others = [
        ...OAUTH_PREFIXES.filter((_, otherIndex) => otherIndex !== index),
        ...EXISTING_PREFIXES,
      ];
      for (const other of others) {
        expect(prefix.startsWith(other)).toBe(false);
        expect(other.startsWith(prefix)).toBe(false);
      }
    }
  });
});
