/**
 * テスト用の R2 の代用品 (`helpers/memory-r2.ts`) の検査。
 */

import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { createMemoryR2 } from './helpers/memory-r2.ts';

describe('createMemoryR2 の保存と取得', () => {
  test('保存した本文の取得と、保存したキーの記録に成功。', async () => {
    const r2 = createMemoryR2();

    await r2.put('exp-7d/a.md', '# 本文');
    await r2.put('exp-7d/b.md', new TextEncoder().encode('# バイト列'));

    assert.deepEqual(r2.putKeys, ['exp-7d/a.md', 'exp-7d/b.md']);
    assert.equal((await r2.get('exp-7d/a.md'))?.body, '# 本文');
    assert.equal(await (await r2.get('exp-7d/b.md'))?.text(), '# バイト列');
    assert.equal(await r2.get('exp-7d/none.md'), null);
  });

  test('head が、本文のバイト数と、拡張子から推測した Content-Type を返すことに成功。', async () => {
    const r2 = createMemoryR2();
    await r2.put('a.md', 'あ');
    await r2.put('a.png', 'png');

    const markdown = await r2.head('a.md');
    const image = await r2.head('a.png');

    assert.equal(markdown?.size, 3);
    assert.equal(markdown?.httpMetadata.contentType, 'text/markdown');
    assert.equal(image?.httpMetadata.contentType, 'image/png');
    assert.equal(await r2.head('none.md'), null);
  });

  test('describeObject で、head が返す情報を差し替えられることに成功。', async () => {
    const r2 = createMemoryR2({
      describeObject: () => ({ size: 100, contentType: 'text/markdown' }),
    });
    r2.store.set('a.png', '本文');

    assert.equal((await r2.head('a.png'))?.size, 100);
    assert.equal((await r2.get('a.png'))?.size, 100);
  });

  test('削除したキーの記録と、実体の削除に成功。', async () => {
    const r2 = createMemoryR2();
    r2.store.set('a.md', '本文');

    await r2.delete('a.md');

    assert.deepEqual(r2.deletedKeys, ['a.md']);
    assert.equal(r2.store.has('a.md'), false);
  });
});

describe('createMemoryR2 のフック', () => {
  test('failPut と failDelete が、記録だけを残して操作を失敗させることに成功。', async () => {
    const r2 = createMemoryR2();
    r2.store.set('keep.md', '本文');
    r2.hooks.failPut = (key) => key === 'ng.md';
    r2.hooks.failDelete = (key) => key === 'keep.md';

    await assert.rejects(r2.put('ng.md', '本文'), /保存の失敗/);
    await assert.rejects(r2.delete('keep.md'), /削除の失敗/);

    assert.deepEqual(r2.putKeys, ['ng.md']);
    assert.equal(r2.store.has('ng.md'), false);
    assert.equal(r2.store.has('keep.md'), true);
  });

  test('failGet が、該当するキーの読み取りだけを失敗させることに成功。', async () => {
    const r2 = createMemoryR2();
    r2.store.set('a.md', '本文');
    r2.store.set('b.md', '本文');
    r2.hooks.failGet = (key) => key === 'a.md';

    await assert.rejects(r2.get('a.md'), /読み取りの失敗/);
    assert.equal((await r2.get('b.md'))?.body, '本文');
  });

  test('beforeHead、beforeGet、beforePut、beforeDelete が、操作の直前に呼ばれることに成功。', async () => {
    const order: string[] = [];
    const r2 = createMemoryR2({
      hooks: {
        beforeHead: (key) => void order.push(`head:${key}`),
        beforeGet: (key) => void order.push(`get:${key}`),
        beforePut: async (key) => {
          order.push(`put:${key}`);
        },
        beforeDelete: async (key) => {
          order.push(`delete:${key}`);
        },
      },
    });

    await r2.put('a.md', '本文');
    await r2.head('a.md');
    await r2.get('a.md');
    await r2.delete('a.md');

    assert.deepEqual(order, [
      'put:a.md',
      'head:a.md',
      'get:a.md',
      'delete:a.md',
    ]);
  });
});
