/**
 * タグの絞り込みの式から作る SQL の条件の検査。
 *
 * 期待値は、SQL とは別に書いた評価器 (`evaluate`) で、タグの全部の組み合わせについて求める。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { parseTagFilter, type TagFilterNode } from '@patto-md/shared';
import { buildTagFilterCondition } from '../src/lib/tag-filter-sql.ts';

/** 式の評価器。文書が持つタグの集合に対して、式が成り立つかを返す。 */
function evaluate(node: TagFilterNode, tags: ReadonlySet<string>): boolean {
  switch (node.kind) {
    case 'tag':
      return tags.has(node.tag);
    case 'not':
      return !evaluate(node.operand, tags);
    case 'and':
      return node.operands.every((operand) => evaluate(operand, tags));
    case 'or':
      return node.operands.some((operand) => evaluate(operand, tags));
  }
}

function parse(input: string): TagFilterNode {
  const result = parseTagFilter(input);
  assert.ok(result.ok, `式の解析に失敗: ${input}`);
  return result.filter;
}

const TAGS = ['a', 'b', 'c'];

/** `TAGS` の部分集合を、すべて数え上げる (タグなしを含む)。 */
function allSubsets(): string[][] {
  return Array.from({ length: 1 << TAGS.length }, (_, mask) =>
    TAGS.filter((_tag, index) => (mask & (1 << index)) !== 0),
  );
}

/** 部分集合ごとに文書を 1 件ずつ作ったデータベース。文書の ID は `doc-` とタグを `+` でつないだ値である。 */
function createDatabase(): DatabaseSync {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE documents (id TEXT PRIMARY KEY);
    CREATE TABLE document_tags (document_id TEXT NOT NULL, tag TEXT NOT NULL, PRIMARY KEY (document_id, tag));
  `);
  for (const subset of allSubsets()) {
    const id = `doc-${subset.join('+')}`;
    sqlite.prepare('INSERT INTO documents (id) VALUES (?)').run(id);
    for (const tag of subset) {
      sqlite
        .prepare('INSERT INTO document_tags (document_id, tag) VALUES (?, ?)')
        .run(id, tag);
    }
  }
  return sqlite;
}

describe('buildTagFilterCondition の束縛変数', () => {
  test('タグ 1 件は、束縛変数 1 個の EXISTS になる。', () => {
    const condition = buildTagFilterCondition(parse('a'), 'd.id');
    assert.deepEqual(condition.params, ['a']);
    assert.equal(condition.sql.match(/\?/g)?.length, 1);
    assert.match(condition.sql, /^EXISTS \(/);
  });

  test('束縛変数は、式に現れる順にタグを並べ、数は SQL の ? と一致する。', () => {
    const condition = buildTagFilterCondition(parse('(c | a) -b a'), 'd.id');
    assert.deepEqual(condition.params, ['c', 'a', 'b', 'a']);
    assert.equal(condition.sql.match(/\?/g)?.length, 4);
  });

  test('タグの文字列は SQL に埋め込まず、束縛変数だけで渡す。', () => {
    const hostile = "x'); DROP TABLE documents; --";
    const condition = buildTagFilterCondition(
      { kind: 'tag', tag: hostile },
      'd.id',
    );
    assert.ok(!condition.sql.includes('DROP'));
    assert.deepEqual(condition.params, [hostile]);
  });

  test('文書の ID の列は、指定した値を使う。', () => {
    const condition = buildTagFilterCondition(parse('a'), 'docs.id');
    assert.ok(condition.sql.includes('t.document_id = docs.id'));
  });
});

describe('buildTagFilterCondition の絞り込みの結果', () => {
  const expressions = [
    'a',
    '-a',
    'a b',
    'a | b',
    'a b | c',
    'a | b c',
    '(a | b) c',
    '-(a | b)',
    '-(a b)',
    '-(-a)',
    'a -b',
    '-a -b -c',
    '(a | b) -(b c)',
    '((a | b) | c) a',
    'a | -a',
    'a -a',
    'none',
    '-none',
    'a | none',
  ];

  const sqlite = createDatabase();

  for (const expression of expressions) {
    test(`式 ${expression} の結果が、評価器と一致する。`, () => {
      const filter = parse(expression);
      const condition = buildTagFilterCondition(filter, 'd.id');
      const rows = sqlite
        .prepare(
          `SELECT d.id AS id FROM documents d WHERE ${condition.sql} ORDER BY d.id`,
        )
        .all(...condition.params) as { id: string }[];
      const expected = allSubsets()
        .filter((subset) => evaluate(filter, new Set(subset)))
        .map((subset) => `doc-${subset.join('+')}`)
        .sort();
      assert.deepEqual(
        rows.map((row) => row.id),
        expected,
      );
    });
  }

  test('他の条件と AND でつないでも、OR の式が他の条件を打ち消さない。', () => {
    const condition = buildTagFilterCondition(parse('a | b'), 'd.id');
    const rows = sqlite
      .prepare(
        `SELECT d.id AS id FROM documents d WHERE d.id != ? AND ${condition.sql} ORDER BY d.id`,
      )
      .all('doc-a', ...condition.params) as { id: string }[];
    assert.ok(!rows.some((row) => row.id === 'doc-a'));
    assert.ok(rows.some((row) => row.id === 'doc-b'));
  });
});
