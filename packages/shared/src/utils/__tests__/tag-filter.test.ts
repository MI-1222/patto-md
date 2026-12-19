import { describe, expect, it } from 'vitest';
import {
  MAX_TAG_FILTER_DEPTH,
  MAX_TAG_FILTER_LENGTH,
  MAX_TAG_FILTER_TERMS,
  MAX_TAG_LENGTH,
} from '../../constants/limits.ts';
import {
  parseTagFilter,
  type TagFilterErrorKind,
  type TagFilterNode,
} from '../tag-filter.ts';

const tag = (name: string): TagFilterNode => ({ kind: 'tag', tag: name });
const not = (operand: TagFilterNode): TagFilterNode => ({
  kind: 'not',
  operand,
});
const and = (...operands: TagFilterNode[]): TagFilterNode => ({
  kind: 'and',
  operands,
});
const or = (...operands: TagFilterNode[]): TagFilterNode => ({
  kind: 'or',
  operands,
});

describe('parseTagFilter の成功', () => {
  it.each<[string, string, TagFilterNode]>([
    ['1 つのタグ', 'a', tag('a')],
    ['前後の空白と大文字は、正規化される', '  A  ', tag('a')],
    ['全角英数字は、半角に正規化される', 'ａｉ', tag('ai')],
    ['空白区切りは AND', 'a b', and(tag('a'), tag('b'))],
    ['3 つの AND', 'a b c', and(tag('a'), tag('b'), tag('c'))],
    ['連続した空白', 'a   b', and(tag('a'), tag('b'))],
    ['全角空白も区切り', 'a\u3000b', and(tag('a'), tag('b'))],
    ['縦棒は OR', 'a|b', or(tag('a'), tag('b'))],
    ['縦棒の前後の空白', 'a | b', or(tag('a'), tag('b'))],
    [
      'AND は OR より強い (左)',
      'a b | c',
      or(and(tag('a'), tag('b')), tag('c')),
    ],
    [
      'AND は OR より強い (右)',
      'a | b c',
      or(tag('a'), and(tag('b'), tag('c'))),
    ],
    [
      '括弧で結びつきを変える',
      '(a|b) c',
      and(or(tag('a'), tag('b')), tag('c')),
    ],
    ['閉じ括弧の直後のタグ', '(a|b)c', and(or(tag('a'), tag('b')), tag('c'))],
    ['開き括弧の直前のタグ', 'a(b|c)', and(tag('a'), or(tag('b'), tag('c')))],
    ['除外', '-a', not(tag('a'))],
    ['除外と AND', '-a b', and(not(tag('a')), tag('b'))],
    ['AND の後の除外', 'a -b', and(tag('a'), not(tag('b')))],
    ['除外と OR は、除外が先に結びつく', '-a|b', or(not(tag('a')), tag('b'))],
    ['グループの除外', '-(a|b)', not(or(tag('a'), tag('b')))],
    ['二重の除外', '-(-a)', not(not(tag('a')))],
    ['要素が 1 つのグループは、要素になる', '((a))', tag('a')],
    [
      '同じ種類の AND は 1 つにまとまる',
      '(a b) c',
      and(tag('a'), tag('b'), tag('c')),
    ],
    [
      '同じ種類の OR は 1 つにまとまる',
      'a | (b | c)',
      or(tag('a'), tag('b'), tag('c')),
    ],
    [
      '異なる種類は、まとまらない',
      '(a b) | c',
      or(and(tag('a'), tag('b')), tag('c')),
    ],
    [
      '全角の括弧、縦棒、ハイフンマイナス',
      '（設計｜運用）\u3000－古い',
      and(or(tag('設計'), tag('運用')), not(tag('古い'))),
    ],
    ['途中のハイフン', 'a-b', tag('a-b')],
    ['記号を含むタグ', 'c++', tag('c++')],
    ['アンパサンドを含むタグ', 'a&b', tag('a&b')],
    ['同じタグの重複も、そのまま残す', 'a a', and(tag('a'), tag('a'))],
    ['絵文字のタグ', '📝 メモ', and(tag('📝'), tag('メモ'))],
    ['途中のハイフンを含むタグの除外', '-a-b', not(tag('a-b'))],
    ['全角の除外とグループ', '－（a b）', not(and(tag('a'), tag('b')))],
  ])('%s の解析に成功。', (_name, input, expected) => {
    expect(parseTagFilter(input)).toEqual({ ok: true, filter: expected });
  });

  it('括弧の入れ子が上限ちょうどの式の解析に成功。', () => {
    const input = `${'('.repeat(MAX_TAG_FILTER_DEPTH)}a${')'.repeat(MAX_TAG_FILTER_DEPTH)}`;
    expect(parseTagFilter(input)).toEqual({ ok: true, filter: tag('a') });
  });

  it('タグの数が上限ちょうどの式の解析に成功。', () => {
    const names = Array.from(
      { length: MAX_TAG_FILTER_TERMS },
      (_, index) => `t${index}`,
    );
    const result = parseTagFilter(names.join(' '));
    expect(result).toEqual({ ok: true, filter: and(...names.map(tag)) });
  });

  it('式の長さが上限ちょうどの解析に成功。', () => {
    const term = 'x'.repeat(MAX_TAG_LENGTH);
    const base = Array.from({ length: 15 }, () => term).join(' ');
    const input = base + ' '.repeat(MAX_TAG_FILTER_LENGTH - base.length);
    expect(input).toHaveLength(MAX_TAG_FILTER_LENGTH);
    expect(parseTagFilter(input).ok).toBe(true);
  });
});

describe('parseTagFilter の失敗', () => {
  it.each<[string, string, TagFilterErrorKind, number]>([
    ['空文字列', '', 'empty', 0],
    ['空白だけ', '   ', 'empty', 0],
    ['末尾の縦棒', 'a |', 'missing-operand', 3],
    ['先頭の縦棒', '| a', 'missing-operand', 0],
    ['縦棒の連続', 'a || b', 'missing-operand', 3],
    ['グループ内の先頭の縦棒', '(|a)', 'missing-operand', 1],
    ['グループ内の末尾の縦棒', '(a|)', 'missing-operand', 3],
    ['空のグループ', '()', 'empty-group', 0],
    ['空白だけのグループ', 'a ( )', 'empty-group', 2],
    ['閉じ括弧が無い', '(a', 'unbalanced-parenthesis', 0],
    ['開き括弧だけ', '(', 'unbalanced-parenthesis', 0],
    ['入れ子の閉じ括弧が足りない', '((a)', 'unbalanced-parenthesis', 0],
    ['開き括弧が無い', 'a)', 'unbalanced-parenthesis', 1],
    ['閉じ括弧だけ', ')', 'unbalanced-parenthesis', 0],
    ['ハイフンだけ', '-', 'unexpected-token', 0],
    ['空白を挟んだ除外', 'a - b', 'unexpected-token', 2],
    ['除外の直後の縦棒', '-|a', 'unexpected-token', 0],
    ['除外の直後の閉じ括弧', '(-)', 'unexpected-token', 1],
    ['空白を挟んだグループの除外', '- (a)', 'unexpected-token', 0],
    ['カンマを含むタグ', 'a,b', 'invalid-tag', 0],
    ['2 つ目のタグが不正', 'a b,c', 'invalid-tag', 2],
    ['ハイフンの連続 (タグの先頭のハイフン)', '--a', 'invalid-tag', 1],
    ['長すぎるタグ', 'x'.repeat(MAX_TAG_LENGTH + 1), 'invalid-tag', 0],
    ['サロゲートペアの後の位置', '📝 ,', 'invalid-tag', 3],
  ])('%s の解析に失敗。', (_name, input, kind, position) => {
    expect(parseTagFilter(input)).toEqual({ ok: false, kind, position });
  });

  it('括弧の入れ子が上限を超える式の解析に失敗。', () => {
    const depth = MAX_TAG_FILTER_DEPTH + 1;
    const input = `${'('.repeat(depth)}a${')'.repeat(depth)}`;
    expect(parseTagFilter(input)).toEqual({
      ok: false,
      kind: 'too-deep',
      position: MAX_TAG_FILTER_DEPTH,
    });
  });

  it('開き括弧だけを上限の長さまで並べた式も、深さの上限で失敗。', () => {
    expect(parseTagFilter('('.repeat(MAX_TAG_FILTER_LENGTH))).toEqual({
      ok: false,
      kind: 'too-deep',
      position: MAX_TAG_FILTER_DEPTH,
    });
  });

  it('タグの数が上限を超える式の解析に失敗。', () => {
    const names = Array.from(
      { length: MAX_TAG_FILTER_TERMS + 1 },
      (_, index) => `t${index}`,
    );
    const input = names.join(' ');
    expect(parseTagFilter(input)).toEqual({
      ok: false,
      kind: 'too-many-terms',
      position: input.lastIndexOf('t'),
    });
  });

  it('同じタグの重複も、タグの数に数える。', () => {
    const input = Array.from(
      { length: MAX_TAG_FILTER_TERMS + 1 },
      () => 'a',
    ).join(' ');
    expect(parseTagFilter(input)).toMatchObject({
      ok: false,
      kind: 'too-many-terms',
    });
  });

  it('式の長さが上限を超える式の解析に失敗。', () => {
    const input = 'a' + ' '.repeat(MAX_TAG_FILTER_LENGTH);
    expect(input).toHaveLength(MAX_TAG_FILTER_LENGTH + 1);
    expect(parseTagFilter(input)).toEqual({
      ok: false,
      kind: 'too-long',
      position: MAX_TAG_FILTER_LENGTH,
    });
  });
});
