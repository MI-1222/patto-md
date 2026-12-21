import { describe, expect, it } from 'vitest';
import { buildLineShareUrl, formatLineHash, parseLineHash } from '../lineHash';

describe('行番号の URL ハッシュ (`lineHash`)', () => {
  describe('ハッシュ解析 (`parseLineHash`)', () => {
    it('単一行ハッシュ(#L15)を正しくパースする。', () => {
      const result = parseLineHash('#L15');
      expect(result).toEqual({ startLine: 15, endLine: 15 });
    });

    it('範囲行ハッシュ(#L15-L30)を正しくパースする。', () => {
      const result = parseLineHash('#L15-L30');
      expect(result).toEqual({ startLine: 15, endLine: 30 });
    });

    it('ハイフン後にLが無い範囲ハッシュ(#L15-30)も受容する。', () => {
      const result = parseLineHash('#L15-30');
      expect(result).toEqual({ startLine: 15, endLine: 30 });
    });

    it('チルダ区切りの範囲ハッシュ(#L15~L30)も受容する。', () => {
      const result = parseLineHash('#L15~L30');
      expect(result).toEqual({ startLine: 15, endLine: 30 });
    });

    it('逆順指定(#L30-L15)された場合に自動で昇順ソートする。', () => {
      const result = parseLineHash('#L30-L15');
      expect(result).toEqual({ startLine: 15, endLine: 30 });
    });

    it('トークンハッシュ(#edit_token=... / #modify_token=...)は無視してnullを返す。', () => {
      expect(
        parseLineHash('#edit_token=pt_edt_0123456789abcdef0123456789abcdef'),
      ).toBeNull();
      expect(
        parseLineHash('#modify_token=pt_mod_0123456789abcdef0123456789abcdef'),
      ).toBeNull();
      expect(parseLineHash('#heading-slug')).toBeNull();
    });

    it('0以下の行番号や不正な形式の場合はnullを返す。', () => {
      expect(parseLineHash('#L0')).toBeNull();
      expect(parseLineHash('#L-5')).toBeNull();
      expect(parseLineHash('#Labc')).toBeNull();
      expect(parseLineHash('')).toBeNull();
      expect(parseLineHash('#')).toBeNull();
    });
  });

  describe('ハッシュ整形 (`formatLineHash`)', () => {
    it('単一行の場合は #L15 を生成する。', () => {
      expect(formatLineHash(15)).toBe('#L15');
      expect(formatLineHash(15, 15)).toBe('#L15');
    });

    it('範囲行の場合は #L15-L30 を生成する。', () => {
      expect(formatLineHash(15, 30)).toBe('#L15-L30');
    });

    it('引数が逆順の場合は自動で正規化する。', () => {
      expect(formatLineHash(30, 15)).toBe('#L15-L30');
    });
  });

  describe('共有URL構築 (`buildLineShareUrl`)', () => {
    it('トークン付きURLから既存ハッシュを除去し、クリーンな行リンクを構築する。', () => {
      const input =
        'https://patto-md.com/p/abc123xyz#edit_token=pt_edt_0123456789abcdef0123456789abcdef';
      const output = buildLineShareUrl(input, 15, 30);
      expect(output).toBe('https://patto-md.com/p/abc123xyz#L15-L30');
    });

    it('相対パスに対しても正しく行ハッシュを付与する。', () => {
      const input = '/p/abc123xyz';
      const output = buildLineShareUrl(input, 20);
      expect(output).toBe('/p/abc123xyz#L20');
    });
  });
});
