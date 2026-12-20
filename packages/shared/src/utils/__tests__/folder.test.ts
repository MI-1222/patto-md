import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FOLDER_SLUG_PATTERN,
  MAX_FOLDER_SLUG_LENGTH,
  MIN_FOLDER_SLUG_LENGTH,
  MIN_RANDOM_FOLDER_SLUG_LENGTH,
  RANDOM_FOLDER_SLUG_LENGTH,
  RESERVED_FOLDER_SLUGS,
} from '../../constants/folder.ts';
import { MAX_TAG_LENGTH } from '../../constants/tag.ts';
import {
  generateRandomFolderSlug,
  isReservedFolderSlug,
  normalizeFolderSlug,
  normalizeTag,
  parseFolderReference,
  splitTagList,
  validateFolderSlug,
  validateTag,
} from '../folder.ts';

describe('normalizeFolderSlug', () => {
  it.each([
    ['前後の空白を除く', '  team-notes  ', 'team-notes'],
    ['大文字を小文字にする', 'Team-Notes', 'team-notes'],
    ['すでに正規の値は変えない', 'team-notes', 'team-notes'],
    ['空文字列は空文字列のまま', '', ''],
  ])('%s。', (_name, input, expected) => {
    expect(normalizeFolderSlug(input)).toBe(expected);
  });
});

describe('isReservedFolderSlug', () => {
  it.each(RESERVED_FOLDER_SLUGS)('予約語 %s を予約済みと判定。', (word) => {
    expect(isReservedFolderSlug(word)).toBe(true);
  });

  it('大文字の予約語も、小文字にそろえて予約済みと判定。', () => {
    expect(isReservedFolderSlug('API')).toBe(true);
    expect(isReservedFolderSlug(' Admin ')).toBe(true);
  });

  it.each(['team-notes', 'api-guide', 'newsletter', 'my-api'])(
    '予約語を含むだけの %s は予約済みと判定しない。',
    (slug) => {
      expect(isReservedFolderSlug(slug)).toBe(false);
    },
  );

  it('予約語の一覧はすべて、slug の形式と長さを満たす。', () => {
    for (const word of RESERVED_FOLDER_SLUGS) {
      expect(FOLDER_SLUG_PATTERN.test(word)).toBe(true);
      expect(word.length).toBeGreaterThanOrEqual(MIN_FOLDER_SLUG_LENGTH);
      expect(word.length).toBeLessThanOrEqual(MAX_FOLDER_SLUG_LENGTH);
    }
  });

  it.each([
    'abuse',
    'admin',
    'aliases',
    'api',
    'assets',
    'auth',
    'documents',
    'edit',
    'folders',
    'login',
    'mcp',
    'mine',
    'new',
    'oauth',
    'resolve',
    'settings',
    'tags',
    'tokens',
    'upload',
  ])('主要な予約語 %s が一覧に含まれる。', (word) => {
    expect(RESERVED_FOLDER_SLUGS).toContain(word);
  });

  it('予約語の一覧に重複が無い。', () => {
    expect(new Set(RESERVED_FOLDER_SLUGS).size).toBe(
      RESERVED_FOLDER_SLUGS.length,
    );
  });
});

describe('validateFolderSlug', () => {
  it.each([
    ['最小の長さ', 'abc'],
    ['最大の長さ', 'a'.repeat(MAX_FOLDER_SLUG_LENGTH)],
    ['数字だけ', '12345'],
    ['ハイフンを含む', 'team-notes-2026'],
    ['数字で始まる', '2026-notes'],
    ['大文字は小文字にそろえて許可', 'Team-Notes'],
    ['前後の空白は除いて許可', '  team-notes '],
  ])('%s の検証に成功。', (_name, input) => {
    expect(validateFolderSlug(input)).toEqual({
      ok: true,
      slug: normalizeFolderSlug(input),
    });
  });

  it.each([
    ['短すぎる', 'ab', 'length'],
    ['空文字列', '', 'length'],
    ['空白だけ', '   ', 'length'],
    ['長すぎる', 'a'.repeat(MAX_FOLDER_SLUG_LENGTH + 1), 'length'],
    ['先頭がハイフン', '-abc', 'format'],
    ['末尾がハイフン', 'abc-', 'format'],
    ['ハイフンの連続', 'ab--cd', 'format'],
    ['アンダースコア', 'ab_cd', 'format'],
    ['スラッシュ', 'ab/cd', 'format'],
    ['ドット', 'ab.cd', 'format'],
    ['内部の空白', 'ab cd', 'format'],
    ['日本語', 'フォルダ名', 'format'],
    ['全角の英数字', 'ＡＢＣ', 'format'],
    ['予約語', 'admin', 'reserved'],
    ['大文字の予約語', 'Settings', 'reserved'],
  ])('%s の検証に失敗。', (_name, input, reason) => {
    expect(validateFolderSlug(input)).toEqual({ ok: false, reason });
  });

  it('予約語の確認を省く指定では、予約語を受け付ける (既存の参照の解決用)。', () => {
    expect(validateFolderSlug('admin', { allowReserved: true })).toEqual({
      ok: true,
      slug: 'admin',
    });
  });

  it('予約語の確認を省く指定でも、長さと形式の検査は省かない。', () => {
    expect(validateFolderSlug('ab', { allowReserved: true })).toEqual({
      ok: false,
      reason: 'length',
    });
    expect(validateFolderSlug('a_b', { allowReserved: true })).toEqual({
      ok: false,
      reason: 'format',
    });
  });
});

/**
 * `crypto.getRandomValues` を、呼び出しごとに用意した並びで埋めるように差し替える。
 * 並びを使い切った後の呼び出しは、最後の並びを繰り返す。
 */
function mockRandomBytes(calls: number[][]): void {
  let callIndex = 0;
  vi.spyOn(globalThis.crypto, 'getRandomValues').mockImplementation(((
    array: Uint8Array,
  ) => {
    const bytes = calls[Math.min(callIndex, calls.length - 1)];
    callIndex += 1;
    for (let i = 0; i < array.length; i += 1) {
      array[i] = bytes[i % bytes.length];
    }
    return array;
  }) as typeof globalThis.crypto.getRandomValues);
}

describe('generateRandomFolderSlug', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('既定の長さで、検証を通る値を返す。', () => {
    for (let i = 0; i < 200; i += 1) {
      const slug = generateRandomFolderSlug();
      expect(slug).toHaveLength(RANDOM_FOLDER_SLUG_LENGTH);
      expect(validateFolderSlug(slug)).toEqual({ ok: true, slug });
    }
  });

  it('36 種の文字すべてを、先頭から順に割り当てる。', () => {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const indexes = Array.from({ length: 36 }, (_, index) => index);
    mockRandomBytes([indexes.concat(indexes)]);
    expect(generateRandomFolderSlug(36)).toBe(alphabet);
  });

  it('長さを指定できる。', () => {
    expect(generateRandomFolderSlug(20)).toHaveLength(20);
  });

  it('252 以上のバイトを捨て、残りから文字を決める。', () => {
    // 252 と 255 は捨てる。0 → a、25 → z、26 → 0、35 → 9、36 → a (剰余)。
    mockRandomBytes([[252, 255, 0, 25, 26, 35, 36, 1, 2, 3, 4, 5, 6, 7, 8, 9]]);
    expect(generateRandomFolderSlug(8)).toBe('az09abcd');
  });

  it('呼び出しのたびに異なる値を返す。', () => {
    const slugs = new Set(
      Array.from({ length: 100 }, () => generateRandomFolderSlug()),
    );
    expect(slugs.size).toBe(100);
  });

  it('偏り除去の境界の 251 は文字に割り当て、252 は捨てる。', () => {
    // 251 → 9、252 は捨てる、251 → 9、その後は 0 から順に a、b、c...。
    mockRandomBytes([
      [251, 252, 251, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    ]);
    expect(generateRandomFolderSlug(8)).toBe('99abcdef');
  });

  it('用意したバッファを使い切ったら、乱数を引き直して続ける。', () => {
    // 長さ 8 のバッファは 16 バイト。最初の 16 バイトで使えるのは末尾の 4 つだけで、残りの 4 文字は引き直しで補う。
    mockRandomBytes([
      [252, 252, 252, 252, 252, 252, 252, 252, 252, 252, 252, 252, 0, 1, 2, 3],
      [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19],
    ]);
    expect(generateRandomFolderSlug(8)).toBe('abcdefgh');
  });

  it('予約語になった場合は引き直す。', () => {
    // 長さ 13 の予約語 administrator に当たる 13 バイトの次に、abcdefghijklm の 13 バイトを置く。
    const administrator = [0, 3, 12, 8, 13, 8, 18, 19, 17, 0, 19, 14, 17];
    const alphabetic = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
    mockRandomBytes([[...administrator, ...alphabetic]]);
    expect(generateRandomFolderSlug(13)).toBe('abcdefghijklm');
  });

  it.each([
    ['0', 0],
    ['負数', -1],
    ['小数', 3.5],
    ['NaN', Number.NaN],
    ['ランダム生成の最小の長さ未満', MIN_RANDOM_FOLDER_SLUG_LENGTH - 1],
    ['最大の長さ超過', MAX_FOLDER_SLUG_LENGTH + 1],
    ['巨大な値', 100000],
  ])('長さに %s を指定すると検証に失敗。', (_name, length) => {
    expect(() => generateRandomFolderSlug(length)).toThrow(RangeError);
  });

  it.each([MIN_RANDOM_FOLDER_SLUG_LENGTH, MAX_FOLDER_SLUG_LENGTH])(
    '長さ %i の指定でも、検証を通る値を返す。',
    (length) => {
      for (let i = 0; i < 200; i += 1) {
        const slug = generateRandomFolderSlug(length);
        expect(slug).toHaveLength(length);
        expect(validateFolderSlug(slug)).toEqual({ ok: true, slug });
      }
    },
  );
});

describe('normalizeTag', () => {
  it.each([
    ['前後の空白を除く', '  メモ  ', 'メモ'],
    ['英大文字を小文字にする', 'AI', 'ai'],
    ['全角の英数字を半角にする', 'ＡＩ２０２６', 'ai2026'],
    ['半角カナを全角カナにする', 'ﾒﾓ', 'メモ'],
    ['分解済みの濁点を合成済みにする', 'か\u3099', 'が'],
    ['小文字化で合成できる並びが変わる文字', 'J\u030C', '\u01F0'],
  ])('%s。', (_name, input, expected) => {
    expect(normalizeTag(input)).toBe(expected);
  });
});

describe('normalizeTag の冪等性', () => {
  it.each(['J\u030C', 'H\u0331', 'T\u0308', 'W\u030A', 'ＡＩ', 'か\u3099'])(
    '%s を 2 回正規化しても、結果が変わらない。',
    (input) => {
      const once = normalizeTag(input);
      expect(normalizeTag(once)).toBe(once);
    },
  );
});

describe('validateTag', () => {
  it.each([
    ['日本語', 'メモ'],
    ['英数字', 'ai-2026'],
    ['絵文字 1 つ', '📝'],
    ['最大の長さ', 'a'.repeat(MAX_TAG_LENGTH)],
    ['最大の長さの日本語', 'あ'.repeat(MAX_TAG_LENGTH)],
    ['最大の長さのサロゲートペア', '📝'.repeat(MAX_TAG_LENGTH)],
    ['ゼロ幅接合子でつないだ絵文字', '👨\u200D👩\u200D👧'],
    ['記号を含む', 'c++'],
    ['途中のハイフン', 'a-b'],
    ['アンパサンドとスラッシュ', 'r&d/設計'],
    ['引用符と感嘆符', '"a"!'],
    ['先頭のシャープ', '#メモ'],
    ['先頭以外の全角ハイフンマイナス', 'ａ－ｂ'],
    ['先頭の長音記号', 'ーメモ'],
    [
      '正規化で短くなる入力 (元は 64 文字で、正規化後は上限ちょうど)',
      'か\u3099'.repeat(MAX_TAG_LENGTH),
    ],
  ])('%s の検証に成功。', (_name, input) => {
    expect(validateTag(input)).toEqual({ ok: true, tag: normalizeTag(input) });
  });

  it.each([
    ['空文字列', '', 'length'],
    ['空白だけ', '   ', 'length'],
    ['長すぎる', 'a'.repeat(MAX_TAG_LENGTH + 1), 'length'],
    ['長すぎるサロゲートペア', '📝'.repeat(MAX_TAG_LENGTH + 1), 'length'],
    ['内部の空白', 'ai 活用', 'format'],
    ['ゼロ幅空白だけ', '\u200B', 'format'],
    ['ゼロ幅接合子だけ', '\u200D', 'format'],
    ['文字の間のゼロ幅空白', 'a\u200Bb', 'format'],
    ['表示方向の上書き', 'ab\u202E', 'format'],
    ['ハングルの塡字', '\u3164', 'format'],
    ['単独の上位サロゲート', 'a\uD800', 'format'],
    ['単独の下位サロゲート', 'a\uDC00', 'format'],
    ['結合文字だけ', '\u0301', 'format'],
    ['点字の空白だけ', '\u2800', 'format'],
    ['結合書記素接合子', 'a\u034F', 'format'],
    ['見える文字を含まない', '\u00A8', 'format'],
    ['内部の全角空白', 'ai\u3000活用', 'format'],
    ['開き括弧', '(draft', 'format'],
    ['閉じ括弧', 'draft)', 'format'],
    ['括弧で囲む', '(draft)', 'format'],
    ['縦棒', 'a|b', 'format'],
    ['全角の括弧', '（draft）', 'format'],
    ['全角の縦棒', 'a｜b', 'format'],
    ['先頭のハイフン', '-draft', 'format'],
    ['先頭の全角ハイフンマイナス', '－draft', 'format'],
    ['ハイフンだけ', '-', 'format'],
    ['カンマ', 'a,b', 'format'],
    ['読点', 'a、b', 'format'],
    ['全角カンマ', 'a\uFF0Cb', 'format'],
    [
      '正規化で長くなり、上限を超える入力 (元は 11 文字)',
      '\uFB03'.repeat(11),
      'length',
    ],
    ['制御文字', 'a\u0007b', 'format'],
    ['改行', 'a\nb', 'format'],
  ])('%s の検証に失敗。', (_name, input, reason) => {
    expect(validateTag(input)).toEqual({ ok: false, reason });
  });

  it('大文字小文字違いのタグは、正規化後に同じ値になる。', () => {
    expect(validateTag('AI')).toEqual({ ok: true, tag: 'ai' });
    expect(validateTag('ai')).toEqual({ ok: true, tag: 'ai' });
  });
});

describe('parseFolderReference', () => {
  it.each([
    ['slug だけ', 'team-notes', 'team-notes'],
    ['前後の空白と大文字', '  Team-Notes ', 'team-notes'],
    ['パス', '/f/team-notes', 'team-notes'],
    ['URL', 'https://patto.example/f/team-notes', 'team-notes'],
    [
      'クエリとハッシュ付きの URL',
      'https://patto.example/f/team-notes?view=settings#top',
      'team-notes',
    ],
    ['末尾のスラッシュ', 'https://patto.example/f/team-notes/', 'team-notes'],
    ['パーセントエンコードされた slug', '/f/Team%2DNotes', 'team-notes'],
    ['予約語の slug も引ける', 'admin', 'admin'],
    ['大文字のスキーム', 'HTTPS://patto.example/f/team-notes', 'team-notes'],
    ['http のスキーム', 'http://localhost:4321/f/team-notes', 'team-notes'],
    [
      '別のホストの URL (ホストは確かめない)',
      'https://other.example/f/team-notes',
      'team-notes',
    ],
  ])('%sから slug を取り出す。', (_name, input, expected) => {
    expect(parseFolderReference(input)).toBe(expected);
  });

  it.each([
    ['空文字列', ''],
    ['空白だけ', '   '],
    ['形式に合わない slug', 'a b'],
    ['短すぎる slug', 'a'],
    ['フォルダのページではない URL', 'https://patto.example/p/abcdefgh1234'],
    ['/f/ の下にさらに階層がある URL', 'https://patto.example/f/a-b/c-d'],
    ['slug の無い /f/', 'https://patto.example/f/'],
    ['壊れたパーセントエンコード', '/f/%E0%A4%A'],
    ['http 以外のスキーム', 'ftp://patto.example/f/team-notes'],
    ['/f/ が先頭にないパス', '/x/f/team-notes'],
    ['ホストの無い URL', 'https://'],
    ['解釈できない URL', 'http://[invalid'],
  ])('%sは null を返す。', (_name, input) => {
    expect(parseFolderReference(input)).toBeNull();
  });
});

describe('splitTagList', () => {
  it.each([
    ['空文字列', '', []],
    ['空白だけ', '  \n ', []],
    ['空白区切り', '設計 運用  メモ', ['設計', '運用', 'メモ']],
    ['半角カンマ区切り', 'a,b, c', ['a', 'b', 'c']],
    ['全角カンマと読点', '設計，運用、メモ', ['設計', '運用', 'メモ']],
    ['先頭と末尾の区切り', ',a,', ['a']],
    ['全角の空白', '設計\u3000運用', ['設計', '運用']],
    [
      '半角の読点と小さい形のカンマ',
      '設計､運用﹐メモ﹑追加',
      ['設計', '運用', 'メモ', '追加'],
    ],
    ['# は取り除かない', '#a b', ['#a', 'b']],
  ])('%sを分ける。', (_name, input, expected) => {
    expect(splitTagList(input)).toEqual(expected);
  });
});
