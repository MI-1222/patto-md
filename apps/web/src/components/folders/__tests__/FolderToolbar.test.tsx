// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { FolderToolbar, type FolderToolbarProps } from '../FolderToolbar';
import { EMPTY_TAG_FILTER } from '../../../lib/documents/tagFilter';

// React 19 の act 環境フラグを有効化。
(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

describe('フォルダの表のツールバー(`FolderToolbar`)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let props: FolderToolbarProps;

  beforeEach(() => {
    container = window.document.createElement('div');
    window.document.body.appendChild(container);
    root = createRoot(container);
    props = {
      tagFilter: EMPTY_TAG_FILTER,
      onOpenTagFilter: vi.fn(),
      onChangeTagFilter: vi.fn(),
      includeDescendants: false,
      onChangeIncludeDescendants: vi.fn(),
    };
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  /** 描画する。 */
  function render(overrides: Partial<FolderToolbarProps> = {}) {
    props = { ...props, ...overrides };
    act(() => {
      root.render(<FolderToolbar {...props} />);
    });
  }

  /** 名前でボタンを探す。 */
  function button(label: string): HTMLButtonElement {
    const found =
      container.querySelector<HTMLButtonElement>(
        `button[aria-label="${label}"]`,
      ) ??
      [...container.querySelectorAll('button')].find(
        (b) => b.textContent === label,
      );
    if (!found) throw new Error(`ボタン ${label} が見つかりません。`);
    return found;
  }

  it('絞り込んでいないときは、選択数を出さず、チップの行も出さない。', () => {
    render();
    const filter = button('タグで絞り込む');
    expect(filter.textContent).toBe('');
    expect(container.textContent).not.toContain('絞り込みを解除');
  });

  it('絞り込みのボタンを押すと、モーダルを開く。', () => {
    render();
    act(() => button('タグで絞り込む').click());
    expect(props.onOpenTagFilter).toHaveBeenCalledTimes(1);
  });

  it('タグを選んでいるときは、選択数をボタンに添え、チップの行を出す。', () => {
    render({ tagFilter: { chips: ['go', 'rust'], expression: '' } });
    const filter = button('タグで絞り込む(2 件選択中)');
    expect(filter.textContent).toBe('2');
    expect(button('タグ go を外す')).toBeDefined();
    expect(button('タグ rust を外す')).toBeDefined();
  });

  it('式で絞り込んでいるときは、1 件として数え、式全体を 1 つのチップにする。', () => {
    render({ tagFilter: { chips: [], expression: 'go | rust' } });
    expect(button('タグで絞り込む(1 件選択中)').textContent).toBe('1');
    expect(button('式 go | rust を外す')).toBeDefined();
  });

  it('チップを外すと、残りのタグで絞り込みを更新し、解除すると空にする。', () => {
    render({ tagFilter: { chips: ['go', 'rust'], expression: '' } });
    act(() => button('タグ go を外す').click());
    expect(props.onChangeTagFilter).toHaveBeenLastCalledWith({
      chips: ['rust'],
      expression: '',
    });
    act(() => button('絞り込みを解除').click());
    expect(props.onChangeTagFilter).toHaveBeenLastCalledWith(EMPTY_TAG_FILTER);
  });

  it('範囲の切り替えは、現在の範囲を押下状態で示し、押すと切り替える。', () => {
    render();
    expect(button('このフォルダ').getAttribute('aria-pressed')).toBe('true');
    expect(button('子孫をまとめて').getAttribute('aria-pressed')).toBe('false');
    act(() => button('子孫をまとめて').click());
    expect(props.onChangeIncludeDescendants).toHaveBeenCalledWith(true);

    render({ includeDescendants: true });
    expect(button('子孫をまとめて').getAttribute('aria-pressed')).toBe('true');
    act(() => button('このフォルダ').click());
    expect(props.onChangeIncludeDescendants).toHaveBeenLastCalledWith(false);
  });
});
