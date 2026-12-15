import { describe, expect, it } from 'vitest';
import { getTabKeyTarget } from '../tabKeys';

const TABS = ['a', 'b', 'c'] as const;

describe('タブのキー操作の移動先(src/lib/ui/tabKeys.ts)', () => {
  it('右矢印で右隣、左矢印で左隣のタブを返す。', () => {
    expect(getTabKeyTarget('ArrowRight', 'a', TABS)).toBe('b');
    expect(getTabKeyTarget('ArrowLeft', 'c', TABS)).toBe('b');
  });

  it('端では、反対側のタブへ回る。', () => {
    expect(getTabKeyTarget('ArrowRight', 'c', TABS)).toBe('a');
    expect(getTabKeyTarget('ArrowLeft', 'a', TABS)).toBe('c');
  });

  it('Home で先頭、End で末尾のタブを返す。', () => {
    expect(getTabKeyTarget('Home', 'c', TABS)).toBe('a');
    expect(getTabKeyTarget('End', 'a', TABS)).toBe('c');
  });

  it('今のタブと同じ位置でも、Home と End はそのタブ自身を返す。', () => {
    expect(getTabKeyTarget('Home', 'a', TABS)).toBe('a');
    expect(getTabKeyTarget('End', 'c', TABS)).toBe('c');
  });

  it('タブが 1 つだけなら、矢印キーでもそのタブ自身を返す。', () => {
    expect(getTabKeyTarget('ArrowRight', 'a', ['a'])).toBe('a');
    expect(getTabKeyTarget('ArrowLeft', 'a', ['a'])).toBe('a');
  });

  it('タブに関係のないキーでは `null` を返す。', () => {
    expect(getTabKeyTarget('ArrowDown', 'a', TABS)).toBeNull();
    expect(getTabKeyTarget('Enter', 'a', TABS)).toBeNull();
    expect(getTabKeyTarget('a', 'a', TABS)).toBeNull();
  });

  it('Alt、Ctrl、Meta を押しているときは、ブラウザの操作 (戻るなど) を妨げないよう `null` を返す。', () => {
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey'] as const) {
      expect(
        getTabKeyTarget('ArrowLeft', 'b', TABS, { [modifier]: true }),
      ).toBeNull();
      expect(
        getTabKeyTarget('Home', 'b', TABS, { [modifier]: true }),
      ).toBeNull();
    }
  });

  it('Shift だけを押しているときは、通常どおり移動先を返す。', () => {
    expect(getTabKeyTarget('ArrowRight', 'a', TABS, { shiftKey: true })).toBe(
      'b',
    );
  });

  it('今のタブが並びに無い場合や、並びが空の場合は `null` を返す。', () => {
    expect(getTabKeyTarget('ArrowRight', 'x', TABS)).toBeNull();
    expect(getTabKeyTarget('Home', 'a', [])).toBeNull();
  });
});
