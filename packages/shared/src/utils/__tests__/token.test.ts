import { describe, expect, it } from 'vitest';
import {
  CAPABILITY_TOKEN_PATTERN,
  EDIT_TOKEN_PATTERN,
  EDIT_TOKEN_PREFIX,
  MODIFY_TOKEN_PATTERN,
  MODIFY_TOKEN_PREFIX,
} from '../../constants/tokens.ts';
import {
  generateCapabilityToken,
  hashToken,
  timingSafeEqualHex,
  verifyTokenHash,
} from '../token.ts';

describe('ケイパビリティトークン生成処理 (`generateCapabilityToken`)', () => {
  it('特権管理トークン(`edit`)がプレフィックス付きで正しい形式で生成されること。', () => {
    const token = generateCapabilityToken('edit');
    expect(token.startsWith(EDIT_TOKEN_PREFIX)).toBe(true);
    expect(EDIT_TOKEN_PATTERN.test(token)).toBe(true);
    expect(CAPABILITY_TOKEN_PATTERN.test(token)).toBe(true);
  });

  it('本文更新専用トークン(`modify`)がプレフィックス付きで正しい形式で生成されること。', () => {
    const token = generateCapabilityToken('modify');
    expect(token.startsWith(MODIFY_TOKEN_PREFIX)).toBe(true);
    expect(MODIFY_TOKEN_PATTERN.test(token)).toBe(true);
    expect(CAPABILITY_TOKEN_PATTERN.test(token)).toBe(true);
  });

  it('連続して生成されたトークンが一意かつ推測不能であること。', () => {
    const tokenA = generateCapabilityToken('edit');
    const tokenB = generateCapabilityToken('edit');
    const tokenC = generateCapabilityToken('modify');

    expect(tokenA).not.toBe(tokenB);
    expect(tokenA).not.toBe(tokenC);
    expect(tokenB).not.toBe(tokenC);
  });
});

describe('トークンハッシュ計算処理 (`hashToken`)', () => {
  it('SHA-256 ハッシュが決定論的かつ小文字64文字の Hex 文字列として算出されること。', async () => {
    const token = 'pt_edt_test-token-value-for-deterministic-test123';
    const hash1 = await hashToken(token);
    const hash2 = await hashToken(token);

    expect(hash1).toBe(hash2);
    expect(hash1.length).toBe(64);
    expect(/^[0-9a-f]{64}$/.test(hash1)).toBe(true);
  });

  it('異なるトークンからは異なるハッシュ値が算出されること。', async () => {
    const hashA = await hashToken(
      'pt_edt_token_A_123456789012345678901234567890123',
    );
    const hashB = await hashToken(
      'pt_edt_token_B_123456789012345678901234567890123',
    );

    expect(hashA).not.toBe(hashB);
  });
});

describe('ハッシュ定数時間比較 (`timingSafeEqualHex`)', () => {
  it('完全に一致する Hex 文字列で `true` を返却すること。', () => {
    const hex =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    expect(timingSafeEqualHex(hex, hex)).toBe(true);
  });

  it('不一致の Hex 文字列で `false` を返却すること。', () => {
    const hexA =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const hexB =
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdee';
    expect(timingSafeEqualHex(hexA, hexB)).toBe(false);
  });

  it('長さが異なる場合に `false` を返却すること。', () => {
    const hexA = '0123456789abcdef';
    const hexB = '0123456789abcdef00';
    expect(timingSafeEqualHex(hexA, hexB)).toBe(false);
  });

  it('不正な Hex 文字が含まれる場合に `false` を返却すること。', () => {
    const hexA =
      'zzzz456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const hexB =
      'zzzz456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    expect(timingSafeEqualHex(hexA, hexB)).toBe(false);
  });
});

describe('平文トークン照合処理 (`verifyTokenHash`)', () => {
  it('平文トークンとそのハッシュ値が正しく検証されること。', async () => {
    const token = generateCapabilityToken('edit');
    const hash = await hashToken(token);

    const isValid = await verifyTokenHash(token, hash);
    expect(isValid).toBe(true);
  });

  it('異なるトークンでは照合失敗 (`false`) となること。', async () => {
    const tokenA = generateCapabilityToken('edit');
    const tokenB = generateCapabilityToken('edit');
    const hashA = await hashToken(tokenA);

    const isValid = await verifyTokenHash(tokenB, hashA);
    expect(isValid).toBe(false);
  });

  it('DB側のハッシュが `null` または `undefined` の場合は安全に `false` となること。', async () => {
    const token = generateCapabilityToken('edit');

    expect(await verifyTokenHash(token, null)).toBe(false);
    expect(await verifyTokenHash(token, undefined)).toBe(false);
    expect(await verifyTokenHash(token, '')).toBe(false);
  });

  it('平文トークンが空文字の場合は `false` となること。', async () => {
    const hash = await hashToken('pt_edt_some_token');
    expect(await verifyTokenHash('', hash)).toBe(false);
  });
});
