import { describe, expect, it } from 'vitest';
import { mergeAttachments } from '../mergeAttachments';

/** テスト用の添付を作る。 */
const attachment = (id: string, r2Key = `exp-7d/uploads/${id}/a.png`) => ({
  id,
  fileName: `${id}.png`,
  fileSize: 100,
  mimeType: 'image/png',
  r2Key,
});

describe('mergeAttachments 添付の統合', () => {
  it('双方が変更していない場合は、最新の添付をそのまま返すことに成功。', () => {
    const base = [attachment('a'), attachment('b')];

    expect(mergeAttachments({ base, mine: base, theirs: base })).toEqual(base);
  });

  it('最新の側で追加された添付を、取り込むことに成功。', () => {
    const base = [attachment('a')];
    const theirs = [attachment('a'), attachment('c')];

    expect(mergeAttachments({ base, mine: base, theirs })).toEqual(theirs);
  });

  it('自分が外した添付を、最新に残っていても外すことに成功。', () => {
    const base = [attachment('a'), attachment('b')];
    const mine = [attachment('a')];

    expect(
      mergeAttachments({ base, mine, theirs: base }).map((item) => item.id),
    ).toEqual(['a']);
  });

  it('最新の側で外された添付は、自分が残していても外すことに成功。', () => {
    const base = [attachment('a'), attachment('b')];
    const theirs = [attachment('a')];

    expect(
      mergeAttachments({ base, mine: base, theirs }).map((item) => item.id),
    ).toEqual(['a']);
  });

  it('最新の側でキーが付け替えられた添付は、最新のキーを使うことに成功。', () => {
    const base = [attachment('a', 'exp-7d/uploads/a/a.png')];
    const theirs = [attachment('a', 'exp-30d/uploads/a/a.png')];

    expect(mergeAttachments({ base, mine: base, theirs })).toEqual(theirs);
  });

  it('自分が外した添付と、最新の側で追加された添付が重なっても、後者を失わないことに成功。', () => {
    const base = [attachment('a'), attachment('b')];
    const mine = [attachment('a')];
    const theirs = [attachment('a'), attachment('b'), attachment('c')];

    expect(
      mergeAttachments({ base, mine, theirs }).map((item) => item.id),
    ).toEqual(['a', 'c']);
  });

  it('自分が外した添付と、キーが全て付け替えられた最新の一覧でも、識別子で照合することに成功。', () => {
    const base = [
      attachment('a', 'exp-7d/uploads/a/a.png'),
      attachment('b', 'exp-7d/uploads/b/b.png'),
    ];
    const mine = [attachment('a', 'exp-7d/uploads/a/a.png')];
    const theirs = [
      attachment('a', 'exp-30d/uploads/a/a.png'),
      attachment('b', 'exp-30d/uploads/b/b.png'),
    ];

    expect(mergeAttachments({ base, mine, theirs })).toEqual([
      attachment('a', 'exp-30d/uploads/a/a.png'),
    ]);
  });
});
