import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  describeExpiry,
  formatManagedDocument,
  toSingleLine,
} from '../src/lib/mcp/mcp-format.ts';
import type { ManagedDocumentRow } from '../src/lib/documents/managed-documents.ts';

describe('toSingleLine', () => {
  for (const [name, input, expected] of [
    ['改行', 'a\nb', 'a b'],
    ['CRLF', 'a\r\nb', 'a b'],
    ['NUL', 'a\u0000b', 'a b'],
    ['ESC', 'a\u001b[31mb', 'a [31mb'],
    ['NEL (U+0085)', 'a\u0085b', 'a b'],
    ['行区切り (U+2028)', 'a\u2028b', 'a b'],
    ['段落区切り (U+2029)', 'a\u2029b', 'a b'],
    ['右から左への上書き (U+202E)', 'a\u202Eb', 'a b'],
    ['連続する空白', 'a   b\t\tc', 'a b c'],
    ['前後の空白', '  a  ', 'a'],
  ] as const) {
    test(`${name} を空白に置き換える。`, () => {
      assert.strictEqual(toSingleLine(input), expected);
    });
  }

  test('ZWJ を残す。', () => {
    assert.strictEqual(
      toSingleLine('\u{1F468}\u200D\u{1F4BB}'),
      '\u{1F468}\u200D\u{1F4BB}',
    );
  });

  test('ZWNJ を残す。', () => {
    assert.strictEqual(toSingleLine('می\u200Cخواهم'), 'می\u200Cخواهم');
  });
});

describe('describeExpiry', () => {
  const now = new Date('2026-12-10T00:00:00.000Z');
  const dayMs = 24 * 60 * 60 * 1000;
  const at = (offsetMs: number) =>
    new Date(now.getTime() + offsetMs).toISOString();

  test('無期限を示す。', () => {
    assert.strictEqual(describeExpiry(null, now), '無期限');
  });

  test('期限まで 3 日ちょうどは、期限が近いとする。', () => {
    assert.match(describeExpiry(at(3 * dayMs), now), /期限が近い/);
  });

  test('期限まで 3 日と 1 ミリ秒は、期限内とする。', () => {
    assert.match(describeExpiry(at(3 * dayMs + 1), now), /\(期限内\)/);
  });

  test('期限ちょうどは、猶予期間とする。', () => {
    assert.match(describeExpiry(at(0), now), /猶予期間のため/);
  });

  test('猶予の終わりの 1 ミリ秒前は、猶予期間とする。', () => {
    assert.match(describeExpiry(at(-7 * dayMs + 1), now), /猶予期間のため/);
  });

  test('猶予の終わりちょうどは、猶予期間も終了とする。', () => {
    assert.match(describeExpiry(at(-7 * dayMs), now), /猶予期間も終了/);
  });
});

describe('formatManagedDocument', () => {
  const row: ManagedDocumentRow = {
    id: 'doc-frozen-01',
    title: '題名',
    description: '凍結された文書の概要',
    visibility: 'public',
    status: 'suspended',
    expires_at: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    owner_user_id: 'user-a',
    owner_provider: 'github',
    folder_id: null,
    folder_slug: null,
    folder_title: null,
    attachment_count: 0,
  };
  const context = {
    publicUrl: 'https://example.test/p/doc-frozen-01',
    tags: [],
    now: new Date('2026-12-10T00:00:00.000Z'),
  };

  test('所有者自身の凍結中の文書の概要は、含める。', () => {
    assert.match(
      formatManagedDocument(row, { ...context, isOwnedByRequester: true }),
      /概要: 凍結された文書の概要/,
    );
  });

  test('所有者以外には、凍結中の文書の概要を含めない。', () => {
    assert.doesNotMatch(
      formatManagedDocument(row, { ...context, isOwnedByRequester: false }),
      /概要:/,
    );
  });
});
