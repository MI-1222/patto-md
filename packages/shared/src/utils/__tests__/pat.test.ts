import { describe, expect, it } from 'vitest';
import { PAT_PATTERN, PATTO_PAT_PREFIX } from '../../constants/tokens.ts';
import {
  calculatePatExpiration,
  generatePat,
  hashPat,
  isPat,
  maskPat,
  verifyPat,
} from '../pat.ts';

describe('パーソナルアクセストークン生成処理 (`generatePat`)', () => {
  it('PATがプレフィックス付きで仕様通りの Base62 形式で生成されること。', () => {
    const token = generatePat();
    expect(token.startsWith(PATTO_PAT_PREFIX)).toBe(true);
    expect(PAT_PATTERN.test(token)).toBe(true);
    expect(token.length).toBe(PATTO_PAT_PREFIX.length + 43);
  });

  it('連続して生成されたトークンが一意かつ推測不能であること。', () => {
    const tokens = new Set<string>();
    for (let i = 0; i < 50; i++) {
      const token = generatePat();
      expect(tokens.has(token)).toBe(false);
      tokens.add(token);
    }
    expect(tokens.size).toBe(50);
  });
});

describe('PATハッシュ計算処理 (`hashPat`)', () => {
  it('SHA-256 ハッシュが決定論的かつ小文字64文字の Hex 文字列として算出されること。', async () => {
    const token = 'pmd_pat_0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdef1';
    const hash1 = await hashPat(token);
    const hash2 = await hashPat(token);

    expect(hash1).toBe(hash2);
    expect(hash1.length).toBe(64);
    expect(/^[0-9a-f]{64}$/.test(hash1)).toBe(true);
  });

  it('異なるトークンからは異なるハッシュ値が算出されること。', async () => {
    const hashA = await hashPat(
      'pmd_pat_tokenA1234567890123456789012345678901234567',
    );
    const hashB = await hashPat(
      'pmd_pat_tokenB1234567890123456789012345678901234567',
    );

    expect(hashA).not.toBe(hashB);
  });
});

describe('PAT定数時間照合処理 (`verifyPat`)', () => {
  it('平文トークンと期待ハッシュ値が一致する場合に `true` を返すこと。', async () => {
    const token = generatePat();
    const hash = await hashPat(token);

    const isValid = await verifyPat(token, hash);
    expect(isValid).toBe(true);
  });

  it('異なるトークンまたは異なるハッシュ値で `false` を返すこと。', async () => {
    const tokenA = generatePat();
    const tokenB = generatePat();
    const hashA = await hashPat(tokenA);

    const isValid = await verifyPat(tokenB, hashA);
    expect(isValid).toBe(false);
  });

  it('空文字や `null`、`undefined` に対しても例外を投げずに `false` を返すこと。', async () => {
    const token = generatePat();
    expect(await verifyPat('', 'somehash')).toBe(false);
    expect(await verifyPat(token, null)).toBe(false);
    expect(await verifyPat(token, undefined)).toBe(false);
    expect(await verifyPat(token, '')).toBe(false);
  });
});

describe('PAT形式判定 (`isPat`)', () => {
  it('正規の PAT 文字列に対して `true` を返すこと。', () => {
    const token = generatePat();
    expect(isPat(token)).toBe(true);
  });

  it('無効なプレフィックスや文字長・文字種に対して `false` を返すこと。', () => {
    expect(isPat('invalid_token')).toBe(false);
    expect(isPat('pt_edt_0123456789012345678901234567890123456789012')).toBe(
      false,
    );
    expect(isPat('pmd_pat_short')).toBe(false);
    // 42文字(1文字不足)。
    expect(isPat('pmd_pat_012345678901234567890123456789012345678901')).toBe(
      false,
    );
    // 44文字(1文字超過)。
    expect(isPat('pmd_pat_01234567890123456789012345678901234567890123')).toBe(
      false,
    );
    expect(isPat('pmd_pat_invalid!character!with!special!symbols!123456')).toBe(
      false,
    );
    expect(isPat('')).toBe(false);
  });
});

describe('PAT有効期限計算 (`calculatePatExpiration`)', () => {
  it('`never` 指定時に `null` を返すこと。', () => {
    expect(calculatePatExpiration('never')).toBe(null);
  });

  it('各プリセットで基準日時から正確な秒数後の ISO 8601 文字列が返されること。', () => {
    const baseDate = new Date('2026-11-01T00:00:00.000Z');

    const exp30d = calculatePatExpiration('30days', baseDate);
    expect(exp30d).toBe(new Date('2026-12-01T00:00:00.000Z').toISOString());

    const exp90d = calculatePatExpiration('90days', baseDate);
    expect(exp90d).toBe(new Date('2027-01-30T00:00:00.000Z').toISOString());

    const exp1y = calculatePatExpiration('1year', baseDate);
    expect(exp1y).toBe(new Date('2027-11-01T00:00:00.000Z').toISOString());
  });
});

describe('PATマスク文字列生成 (`maskPat`)', () => {
  it('トークンのプレフィックスと末尾4文字が残り、中間がマスクされること。', () => {
    const token = 'pmd_pat_123456789012345678901234567890123456789abcd';
    const masked = maskPat(token);
    expect(masked).toBe('pmd_pat_...abcd');
  });

  it('不正な形式や短い文字列でも安全にフォールバックすること。', () => {
    expect(maskPat('')).toBe('pmd_pat_...');
    expect(maskPat('invalid')).toBe('pmd_pat_...');
  });
});
