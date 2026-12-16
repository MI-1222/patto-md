import { describe, expect, it } from 'vitest';
import {
  findDanglingAssetReferences,
  remapAssetKeys,
} from '../assetReferences';

const attachments = [
  { r2Key: 'exp-7d/uploads/aaa/figure.png' },
  { r2Key: 'exp-7d/uploads/bbb/図 1.png' },
];

describe('findDanglingAssetReferences 添付の無い画像の参照の検出', () => {
  it('すべての参照に添付がある場合は、空を返すことに成功。', () => {
    const text = '![図](/api/assets/exp-7d/uploads/aaa/figure.png)\n';

    expect(findDanglingAssetReferences(text, attachments)).toEqual([]);
  });

  it('添付に無いキーの参照を、本文の順に、重複を除いて返すことに成功。', () => {
    const text = [
      '![一](/api/assets/exp-7d/uploads/zzz/one.png)',
      '![二](/api/assets/exp-7d/uploads/aaa/figure.png)',
      '![三](/api/assets/exp-7d/uploads/yyy/two.png)',
      '![四](/api/assets/exp-7d/uploads/zzz/one.png)',
    ].join('\n');

    expect(findDanglingAssetReferences(text, attachments)).toEqual([
      'exp-7d/uploads/zzz/one.png',
      'exp-7d/uploads/yyy/two.png',
    ]);
  });

  it('パーセントエンコードされた参照は、復号したキーで照合することに成功。', () => {
    const text = '![図](/api/assets/exp-7d/uploads/aaa/figure%2Epng)\n';

    expect(findDanglingAssetReferences(text, attachments)).toEqual([]);
  });

  it('空白を含むキーの参照が、空白の手前で切れても、添付のキーの先頭と一致すれば、検出しないことに成功。', () => {
    const text = '![図](</api/assets/exp-7d/uploads/bbb/図 1.png>)\n';

    expect(findDanglingAssetReferences(text, attachments)).toEqual([]);
  });

  it('クエリやフラグメントの付いた参照は、それらを除いたキーで照合することに成功。', () => {
    const text = [
      '![一](/api/assets/exp-7d/uploads/aaa/figure.png?size=small)',
      '![二](/api/assets/exp-7d/uploads/aaa/figure.png#top)',
    ].join('\n');

    expect(findDanglingAssetReferences(text, attachments)).toEqual([]);
  });

  it('参照が無い本文は、空を返すことに成功。', () => {
    expect(findDanglingAssetReferences('本文だけ。\n', attachments)).toEqual(
      [],
    );
  });

  it('添付が空の場合は、すべての参照を返すことに成功。', () => {
    const text = '![図](/api/assets/exp-7d/uploads/aaa/figure.png)\n';

    expect(findDanglingAssetReferences(text, [])).toEqual([
      'exp-7d/uploads/aaa/figure.png',
    ]);
  });
});

describe('remapAssetKeys 添付のキーの付け替え', () => {
  const from = [
    { id: 'a', r2Key: 'exp-7d/uploads/a/a.png' },
    { id: 'b', r2Key: 'exp-7d/uploads/b/b.png' },
  ];

  it('識別子が同じで、キーが変わった添付の参照を、新しいキーへ付け替えることに成功。', () => {
    const to = [
      { id: 'a', r2Key: 'exp-30d/uploads/a/a.png' },
      { id: 'b', r2Key: 'exp-30d/uploads/b/b.png' },
    ];
    const text =
      '![一](/api/assets/exp-7d/uploads/a/a.png)\n![二](/api/assets/exp-7d/uploads/b/b.png)\n![三](/api/assets/exp-7d/uploads/a/a.png)\n';

    expect(remapAssetKeys(text, from, to)).toBe(
      '![一](/api/assets/exp-30d/uploads/a/a.png)\n![二](/api/assets/exp-30d/uploads/b/b.png)\n![三](/api/assets/exp-30d/uploads/a/a.png)\n',
    );
  });

  it('キーが同じ添付と、最新の側に無い添付は、そのままにすることに成功。', () => {
    const to = [{ id: 'a', r2Key: 'exp-7d/uploads/a/a.png' }];
    const text =
      '![一](/api/assets/exp-7d/uploads/a/a.png)\n![二](/api/assets/exp-7d/uploads/b/b.png)\n';

    expect(remapAssetKeys(text, from, to)).toBe(text);
  });

  it('参照の無い本文は、そのまま返すことに成功。', () => {
    expect(remapAssetKeys('本文。\n', from, [])).toBe('本文。\n');
  });
});
