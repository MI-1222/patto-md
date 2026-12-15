import { describe, expect, it } from 'vitest';
import { MAX_TAG_LENGTH, MAX_TAGS_PER_DOCUMENT } from '@patto-md/shared';
import { parseFolderOption, parseTagOption } from '../src/lib/destination.ts';

describe('--folder の解釈 (parseFolderOption)', () => {
  it.each([
    ['slug', 'team-notes', 'team-notes'],
    ['大文字の slug', 'Team-Notes', 'team-notes'],
    ['URL', 'https://patto.example/f/team-notes', 'team-notes'],
    ['数値に変換された slug', 2026, '2026'],
  ])('%sから slug を取り出す。', (_name, input, expected) => {
    expect(parseFolderOption(input)).toEqual({ ok: true, value: expected });
  });

  it.each([
    ['空文字列', ''],
    ['値の無い指定 (true)', true],
    ['空白を含む', 'a b'],
    ['フォルダのページではない URL', 'https://patto.example/p/abcdefgh1234'],
  ])('%sは案内の文言で拒否する。', (_name, input) => {
    const result = parseFolderOption(input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('--folder');
    }
  });
});

describe('--tag の解釈 (parseTagOption)', () => {
  it('1 つの指定を、そのままタグにする。', () => {
    expect(parseTagOption('設計')).toEqual({ ok: true, value: ['設計'] });
  });

  it('繰り返しの指定と、カンマ・空白区切りをまとめ、重複を除く。', () => {
    expect(parseTagOption(['設計', '運用,メモ', '設計 追加'])).toEqual({
      ok: true,
      value: ['設計', '運用', 'メモ', '追加'],
    });
  });

  it('タグを正規化する (大文字と全角)。', () => {
    expect(parseTagOption(['MCP', 'ＭＣＰ'])).toEqual({
      ok: true,
      value: ['mcp'],
    });
  });

  it('数値に変換された指定を、文字列として扱う。', () => {
    expect(parseTagOption(2026)).toEqual({ ok: true, value: ['2026'] });
  });

  it.each([
    ['値の無い指定 (true)', true],
    ['空文字列', ''],
    ['区切りだけ', ' , '],
    ['繰り返しの指定の途中の空文字列', ['設計', '']],
  ])('%sは、空の指定として拒否する。', (_name, input) => {
    const result = parseTagOption(input);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('--tag');
      expect(result.message).toContain('空の指定');
    }
  });

  it('使えないタグは、そのタグと理由を示して拒否する。', () => {
    const result = parseTagOption(['設計', '-古い']);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain('「-古い」');
      expect(result.message).toContain('先頭にハイフン');
    }
  });

  it('長すぎるタグは、長さの範囲を示して拒否する。', () => {
    const result = parseTagOption('a'.repeat(MAX_TAG_LENGTH + 1));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain(`1〜${MAX_TAG_LENGTH} 文字`);
    }
  });

  it('1 文書の上限を超える件数を拒否する。', () => {
    const tags = Array.from(
      { length: MAX_TAGS_PER_DOCUMENT + 1 },
      (_, index) => `tag${index}`,
    );
    const result = parseTagOption(tags);
    expect(result.ok).toBe(false);
  });
});
